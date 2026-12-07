import { Injectable, NgZone } from '@angular/core';
import { ApiService } from './api.service';
import { LoginRequest, LoginResponse, Role } from '../models/user.model';
import { BehaviorSubject, EMPTY, Observable, catchError, switchMap, tap } from 'rxjs';
import { Router } from '@angular/router';
import { memoriserCompte, ouvrirCompte } from '../hors-ligne/comptes-hors-ligne';

/** Rôles qui travaillent hors ligne : postes et centres de santé (facturation CSU de l'Espace PS). */
function travailleHorsLigne(session: LoginResponse): boolean {
  const role = session.roleEffectif
    ?? (session.role === Role.STRUCTURE_SANITAIRE
      ? (session.structureType === 'PS' ? Role.POSTE_SANTE : Role.CENTRE_SANTE)
      : session.role);
  return role === Role.POSTE_SANTE || role === Role.CENTRE_SANTE;
}

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly USER_KEY = 'csu_user';
  /** Ancienne clé d'horodatage (sessions historiques) : purgée au nettoyage. */
  private readonly LEGACY_EXPIRY_KEY = 'csu_session_expiry';
  /**
   * Stockage de la session : `localStorage`, pour qu'elle SURVIVE à la fermeture de l'onglet,
   * au rechargement et surtout au redémarrage de l'appareil (PWA mobile : téléphone éteint puis
   * rallumé). La durée de vie reste bornée par deux garde-fous : l'expiration réelle du jeton JWT
   * (24 h côté serveur → auto-logout programmé + purge au démarrage) et la déconnexion après
   * 30 min d'inactivité écran affiché (l'arrière-plan ne compte pas). Un jeton expiré est purgé au démarrage, donc
   * la persistance n'ouvre jamais une session au-delà de la validité du jeton.
   */
  private readonly store: Storage = localStorage;

  // ----- Session hors ligne -----
  /**
   * Session ouverte sans réseau (mot de passe reconnu par l'appareil). Son jeton a pu expirer :
   * elle reste ouverte tant qu'on travaille hors ligne, mais rien n'est envoyé au serveur avec
   * un jeton périmé — l'agent se reconnecte d'abord (cf. reconnexionRequise$).
   */
  private readonly HORS_LIGNE_KEY = 'csu_session_hors_ligne';
  /** Identifiant tapé à la connexion : sert à la reconnexion sans quitter l'écran. */
  private readonly IDENTIFIANT_KEY = 'csu_identifiant';
  /** Horodatage (ms) de la dernière activité utilisateur pour l'expiration du cache/session. */
  private readonly ACTIVITY_KEY = 'csu_derniere_activite';
  /** Rappel de téléchargement des factures : une fois par connexion, pour les postes. */
  private readonly RAPPEL_FACTURE_POSTE_KEY = 'csu_rappel_facture_poste_affiche';
  /** Rappel d'envoi : réinitialisé à chaque nouvelle connexion d'un poste. */
  private readonly RAPPEL_ENVOI_FACTURE_POSTE_KEY = 'csu_rappel_envoi_facture_poste_affiche';
  /** Durée maximale d'inactivité (30 min) avant purge du cache et redirection vers la connexion. */
  private readonly DUREE_INACTIVITE_MS = 30 * 60 * 1000;
  private readonly INTERVALLE_ECRITURE_ACTIVITE_MS = 30_000;
  private readonly MAX_SET_TIMEOUT_MS = 2_147_483_647;
  /** Le serveur est joignable mais la session hors ligne a expiré : il faut se reconnecter. */
  readonly reconnexionRequise$ = new BehaviorSubject<boolean>(false);

  private tokenTimer: ReturnType<typeof setTimeout> | null = null;
  private inactiviteTimer: ReturnType<typeof setTimeout> | null = null;
  private dernierEnregistrementActivite = 0;
  private surveillanceInitialisee = false;
  private redirectionEnCours = false;

  constructor(private api: ApiService, private router: Router, private zone: NgZone) {
    // Purge d'un éventuel horodatage d'expiration historique (plus utilisé : l'expiration
    // est désormais déduite du jeton). La session (USER_KEY) est volontairement conservée.
    this.store.removeItem(this.LEGACY_EXPIRY_KEY);

    // Au démarrage de l'application, on vérifie l'état de la session existante
    // à partir de l'expiration réelle du token JWT et du délai d'inactivité.
    if (this.getRawToken()) {
      if (!this.estSessionHorsLigne()) {
        if (this.isSessionExpired() || this.estInactifDepuisTropLongtemps()) {
          this.clearSession();
          this.api.invalidateCache();
        } else {
          this.enregistrerActivite(true);
          this.planifierExpirations();
          setTimeout(() => this.rafraichirSessionSilencieusement(), 0);
        }
      }
    }
  }

  login(request: LoginRequest): Observable<LoginResponse> {
    return this.api.post<LoginResponse>('/auth/login', request).pipe(
      tap(res => {
        this.store.setItem(this.USER_KEY, JSON.stringify(res));
        try { sessionStorage.removeItem(this.RAPPEL_FACTURE_POSTE_KEY); } catch { /* stockage indisponible */ }
        try { sessionStorage.removeItem(this.RAPPEL_ENVOI_FACTURE_POSTE_KEY); } catch { /* stockage indisponible */ }
        this.store.removeItem(this.HORS_LIGNE_KEY);
        this.store.setItem(this.IDENTIFIANT_KEY, request.email || '');
        this.reconnexionRequise$.next(false);
        this.enregistrerActivite(true);
        this.planifierExpirations();
      })
    );
  }

  /**
   * Mémorise, chiffrée par le mot de passe, la session d'un poste ou d'un centre de santé :
   * l'agent pourra entrer sur cet appareil sans réseau. Sans effet pour les autres rôles.
   */
  memoriserPourHorsLigne(identifiant: string, motDePasse: string, session: LoginResponse): void {
    if (!travailleHorsLigne(session) || session.mustChangePassword) return;
    memoriserCompte(identifiant, motDePasse, session).catch(() => { /* mode hors ligne simplement indisponible */ });
  }

  /**
   * Connexion sans réseau : le mot de passe ouvre la session mémorisée lors de la dernière
   * connexion en ligne. Lève ErreurConnexionHorsLigne (inconnu, expiré, mot de passe…).
   */
  async connexionHorsLigne(identifiant: string, motDePasse: string): Promise<LoginResponse> {
    const session = await ouvrirCompte(identifiant, motDePasse);
    this.zone.run(() => {
      this.store.setItem(this.USER_KEY, JSON.stringify(session));
      try { sessionStorage.removeItem(this.RAPPEL_FACTURE_POSTE_KEY); } catch { /* stockage indisponible */ }
      try { sessionStorage.removeItem(this.RAPPEL_ENVOI_FACTURE_POSTE_KEY); } catch { /* stockage indisponible */ }
      this.store.setItem(this.HORS_LIGNE_KEY, '1');
      this.store.setItem(this.IDENTIFIANT_KEY, identifiant);
      this.reconnexionRequise$.next(false);
      this.enregistrerActivite(true);
    });
    return session;
  }

  /** Reconnexion en ligne sans quitter l'écran (session hors ligne expirée, réseau revenu). */
  reconnecter(motDePasse: string): Observable<LoginResponse> {
    const identifiant = this.store.getItem(this.IDENTIFIANT_KEY) || this.getCurrentUser()?.username
      || this.getCurrentUser()?.email || '';
    return this.login({ email: identifiant, password: motDePasse } as LoginRequest).pipe(
      tap(res => this.memoriserPourHorsLigne(identifiant, motDePasse, res))
    );
  }

  /** Session ouverte hors ligne (jeton peut-être expiré). */
  estSessionHorsLigne(): boolean {
    return this.store.getItem(this.HORS_LIGNE_KEY) === '1';
  }

  /** Le serveur a refusé le jeton d'une session hors ligne : on garde la session, on demande la reconnexion. */
  signalerReconnexionRequise(): void {
    if (!this.reconnexionRequise$.value) this.zone.run(() => this.reconnexionRequise$.next(true));
  }

  /**
   * Change le mot de passe de l'utilisateur connecté et lève le drapeau
   * « mot de passe à changer » posé lors d'une création en masse.
   *
   * Le changement ne renvoie pas de jeton : l'ancien porte encore le claim « mot de passe
   * provisoire » (mcp), que le backend refuse en 403 partout SAUF sur /auth/moi. Sans
   * rafraîchissement, l'espace ouvert juste après récoltait ce 403 et retombait sur le
   * login. On enchaîne donc un /auth/moi, qui émet un jeton NEUF (mcp levé) et le contexte
   * à jour, puis on le stocke — la redirection dispose alors d'une session pleinement valide.
   */
  changePassword(ancienMotDePasse: string, nouveauMotDePasse: string): Observable<LoginResponse> {
    return this.api.post<void>('/auth/change-password', { ancienMotDePasse, nouveauMotDePasse }).pipe(
      switchMap(() => this.api.get<LoginResponse>('/auth/moi')),
      tap(res => {
        this.store.setItem(this.USER_KEY, JSON.stringify(res));
        this.enregistrerActivite(true);
        this.planifierExpirations();
      })
    );
  }

  logout(): void {
    this.annulerMinuteries();
    this.clearSession();
    // Sécurité : on purge le cache des données pour ne pas exposer celles de la session précédente.
    this.api.invalidateCache();
    this.router.navigate(['/auth/login']);
  }

  /**
   * Expire la session et le cache puis redirige vers la page de connexion avec un motif
   * lisible (sans boucle si déjà sur `/auth/login`).
   */
  expirerSessionEtRediriger(raison: 'session-expiree' | 'inactivite' = 'session-expiree'): void {
    this.annulerMinuteries();
    this.clearSession();
    this.api.invalidateCache();
    if (this.redirectionEnCours) return;
    if (this.router.url.startsWith('/auth/login')) return;
    this.redirectionEnCours = true;
    this.zone.run(() => {
      this.router.navigate(['/auth/login'], { queryParams: { raison } })
        .finally(() => { this.redirectionEnCours = false; });
    });
  }

  /**
   * Arme la surveillance globale (inactivité, retour sur l'onglet, synchronisation multi-onglets)
   * afin de purger tout cache expiré et renvoyer vers la page de connexion.
   */
  initialiserSurveillanceSession(): void {
    if (this.surveillanceInitialisee || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    this.surveillanceInitialisee = true;
    this.verifierValiditeSession();

    this.zone.runOutsideAngular(() => {
      const surActivite = () => this.enregistrerActivite();
      for (const evt of ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const) {
        window.addEventListener(evt, surActivite, { passive: true });
      }
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.verifierValiditeSession();
        }
      });
      window.addEventListener('focus', () => this.verifierValiditeSession());
      window.addEventListener('storage', (event: StorageEvent) => {
        if (event.key === this.USER_KEY && !event.newValue) {
          this.annulerMinuteries();
          this.api.invalidateCache();
          if (!this.router.url.startsWith('/auth/login')) {
            this.zone.run(() => this.router.navigate(['/auth/login'], { queryParams: { raison: 'session-expiree' } }));
          }
        }
      });
    });
  }

  /** Enregistre une activité utilisateur pour repousser l'expiration d'inactivité. */
  enregistrerActivite(forcer = false): void {
    if (!this.getRawToken() || this.estSessionHorsLigne()) return;
    const maintenant = Date.now();
    if (!forcer && maintenant - this.dernierEnregistrementActivite < this.INTERVALLE_ECRITURE_ACTIVITE_MS) {
      return;
    }
    if (!forcer && this.isSessionExpired()) {
      this.expirerSessionEtRediriger('session-expiree');
      return;
    }
    if (!forcer && this.estInactifDepuisTropLongtemps()) {
      this.expirerSessionEtRediriger('inactivite');
      return;
    }
    this.dernierEnregistrementActivite = maintenant;
    try { this.store.setItem(this.ACTIVITY_KEY, String(maintenant)); } catch { /* stockage indisponible */ }
    this.planifierMinuterieInactivite();
  }

  private verifierValiditeSession(): void {
    this.api.purgerCacheExpire();
    if (!this.getRawToken() || this.estSessionHorsLigne()) {
      return;
    }
    if (this.isSessionExpired()) {
      this.expirerSessionEtRediriger('session-expiree');
      return;
    }
    if (this.estInactifDepuisTropLongtemps()) {
      this.expirerSessionEtRediriger('inactivite');
      return;
    }
    this.planifierExpirations();
  }

  private estInactifDepuisTropLongtemps(): boolean {
    try {
      const brut = this.store.getItem(this.ACTIVITY_KEY);
      if (!brut) return false;
      const derniereActivite = Number(brut);
      return Number.isFinite(derniereActivite) && Date.now() - derniereActivite >= this.DUREE_INACTIVITE_MS;
    } catch {
      return false;
    }
  }

  private planifierExpirations(): void {
    this.planifierExpirationJeton();
    this.planifierMinuterieInactivite();
  }

  private planifierExpirationJeton(): void {
    if (this.tokenTimer) {
      clearTimeout(this.tokenTimer);
      this.tokenTimer = null;
    }
    if (!this.getRawToken() || this.estSessionHorsLigne()) return;
    const restant = this.getExpiry() - Date.now();
    if (restant <= 0) {
      this.expirerSessionEtRediriger('session-expiree');
      return;
    }
    const delai = Math.min(restant, this.MAX_SET_TIMEOUT_MS);
    this.zone.runOutsideAngular(() => {
      this.tokenTimer = setTimeout(() => {
        if (this.isSessionExpired()) {
          this.expirerSessionEtRediriger('session-expiree');
        } else {
          this.planifierExpirationJeton();
        }
      }, delai);
    });
  }

  private planifierMinuterieInactivite(): void {
    if (this.inactiviteTimer) {
      clearTimeout(this.inactiviteTimer);
      this.inactiviteTimer = null;
    }
    if (!this.getRawToken() || this.estSessionHorsLigne()) return;
    let derniere = this.dernierEnregistrementActivite;
    try {
      const brut = Number(this.store.getItem(this.ACTIVITY_KEY));
      if (Number.isFinite(brut) && brut > 0) derniere = brut;
    } catch { /* stockage indisponible */ }
    const restant = derniere > 0
      ? Math.max(0, this.DUREE_INACTIVITE_MS - (Date.now() - derniere))
      : this.DUREE_INACTIVITE_MS;
    this.zone.runOutsideAngular(() => {
      this.inactiviteTimer = setTimeout(() => {
        if (this.estInactifDepuisTropLongtemps()) {
          this.expirerSessionEtRediriger('inactivite');
        } else {
          this.planifierMinuterieInactivite();
        }
      }, restant);
    });
  }

  private annulerMinuteries(): void {
    if (this.tokenTimer) {
      clearTimeout(this.tokenTimer);
      this.tokenTimer = null;
    }
    if (this.inactiviteTimer) {
      clearTimeout(this.inactiviteTimer);
      this.inactiviteTimer = null;
    }
  }

  /**
   * Met à jour l'utilisateur mémorisé dans le MÊME stockage que la session (ex. après un
   * pointage d'arrivée/départ). Évite d'écrire en dur dans un stockage différent de `store`.
   */
  majUtilisateurCourant(user: LoginResponse): void {
    this.store.setItem(this.USER_KEY, JSON.stringify(user));
  }

  getCurrentUser(): LoginResponse | null {
    const userStr = this.store.getItem(this.USER_KEY);
    if (!userStr) {
      return null;
    }
    if (!this.estSessionHorsLigne() && (this.isSessionExpired() || this.estInactifDepuisTropLongtemps())) {
      const raison = this.isSessionExpired() ? 'session-expiree' : 'inactivite';
      // Session expirée : on purge session + cache et on renvoie vers la connexion.
      this.expirerSessionEtRediriger(raison);
      return null;
    }
    try {
      return JSON.parse(userStr);
    } catch {
      this.clearSession();
      return null;
    }
  }

  isLoggedIn(): boolean {
    return !!this.getCurrentUser();
  }

  /** Vrai si le token est absent/illisible ou si son expiration est dépassée. */
  isSessionExpired(): boolean {
    const expiry = this.getExpiry();
    // Token présent mais expiration illisible → considéré expiré (token corrompu).
    if (expiry <= 0) return true;
    return Date.now() >= expiry;
  }

  getToken(): string | null {
    const user = this.getCurrentUser();
    // Session hors ligne au jeton périmé : on n'envoie pas un jeton que le serveur refusera.
    return user && !this.isSessionExpired() ? user.token : null;
  }

  hasRole(role: Role): boolean {
    const user = this.getCurrentUser();
    return user ? user.role === role : false;
  }

  isPharmacien(): boolean { return this.hasRole(Role.PHARMACIEN); }
  isServiceRegional(): boolean { return this.hasRole(Role.SERVICE_REGIONAL); }
  isControleur(): boolean { return this.hasRole(Role.CONTROLEUR) || this.getCurrentUser()?.role === Role.CONTROLEUR; }
  isAdminSR(): boolean { return (this.isServiceRegional() || this.isAdmin()) && !this.isControleur(); }
  isServiceCentral(): boolean { return this.hasRole(Role.SERVICE_CENTRAL); }
  isAdmin(): boolean { return this.hasRole(Role.ADMIN); }
  isBcsu(): boolean { return this.hasRole(Role.BCSU); }
  isDistrict(): boolean { return this.hasRole(Role.DISTRICT); }

  /**
   * Rôle réellement appliqué. Les comptes portant le rôle générique historique
   * `STRUCTURE_SANITAIRE` sont résolus en `POSTE_SANTE` / `CENTRE_SANTE` selon le type
   * de leur structure — c'est ce que fait déjà le serveur, on le reproduit ici pour que
   * les guards et la navigation raisonnent sur la même valeur.
   */
  getRoleEffectif(): Role | undefined {
    const user = this.getCurrentUser();
    if (!user) return undefined;
    if (user.roleEffectif) return user.roleEffectif;
    if (user.role !== Role.STRUCTURE_SANITAIRE) return user.role;
    return user.structureType === 'PS' ? Role.POSTE_SANTE : Role.CENTRE_SANTE;
  }

  /** Tout point de soins : poste, centre, EPS — quel que soit le rôle porté par le compte. */
  isStructureSanitaire(): boolean {
    const role = this.getRoleEffectif();
    return role === Role.POSTE_SANTE || role === Role.CENTRE_SANTE
      || role === Role.STRUCTURE_SANITAIRE;
  }

  isPosteDeSante(): boolean { return this.getRoleEffectif() === Role.POSTE_SANTE; }
  isCentreDeSante(): boolean { return this.getRoleEffectif() === Role.CENTRE_SANTE; }

  /**
   * Capacité district : compte District, ou centre de santé désigné « siège du district »
   * (double casquette — il garde son espace centre et gagne les écrans du district).
   */
  aCapaciteDistrict(): boolean {
    if (this.isDistrict()) return true;
    const user = this.getCurrentUser();
    return !!user?.siegeDistrict && !!user.districtId && this.isCentreDeSante();
  }

  /** Consolidation district (§9) : réservée au district (compte District ou centre siège). */
  canConsolider(): boolean {
    return this.aCapaciteDistrict();
  }

  getStructureNom(): string | undefined {
    return this.getCurrentUser()?.structureNom;
  }

  getDistrictId(): string | undefined {
    return this.getCurrentUser()?.districtId;
  }

  /** Gestion des pharmacies : Service Régional uniquement (Central et Admin exclus). */
  canManagePharmacies(): boolean {
    return this.isServiceRegional();
  }

  // ----- Gestion de l'expiration (basée sur le token JWT) -----

  /** Lit le token brut depuis le stockage, sans contrôle d'expiration (évite la récursion). */
  private getRawToken(): string | null {
    const userStr = this.store.getItem(this.USER_KEY);
    if (!userStr) return null;
    try {
      return JSON.parse(userStr).token ?? null;
    } catch {
      return null;
    }
  }

  /** Instant d'expiration (ms epoch) de la session, déduit du claim `exp` du token. */
  private getExpiry(): number {
    const token = this.getRawToken();
    return token ? this.decodeTokenExpiry(token) : 0;
  }

  /**
   * Décode le claim `exp` (en secondes) du JWT et le convertit en ms epoch.
   * Renvoie 0 si le token est malformé ou dépourvu d'expiration.
   */
  private decodeTokenExpiry(token: string): number {
    try {
      const payload = token.split('.')[1];
      if (!payload) return 0;
      // base64url -> base64, avec ajout du padding nécessaire pour atob()
      let base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
      const pad = base64.length % 4;
      if (pad === 2) {
        base64 += '==';
      } else if (pad === 3) {
        base64 += '=';
      }
      const json = decodeURIComponent(
        atob(base64)
          .split('')
          .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      );
      const claims = JSON.parse(json);
      return typeof claims.exp === 'number' ? claims.exp * 1000 : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Renouvelle silencieusement le jeton et le contexte utilisateur auprès du serveur.
   * Permet de prolonger la session sans déconnecter l'utilisateur.
   */
  private rafraichirSessionSilencieusement(): void {
    if (!this.getRawToken() || this.estSessionHorsLigne() || this.isSessionExpired()) {
      return;
    }
    this.api.get<LoginResponse>('/auth/moi', { skipLoading: true, arrierePlan: true, fresh: true })
      .pipe(catchError(() => EMPTY))
      .subscribe(res => {
        if (res?.token && this.getRawToken()) {
          this.store.setItem(this.USER_KEY, JSON.stringify(res));
          this.enregistrerActivite(true);
          this.planifierExpirations();
        }
      });
  }

  /** Vide la session locale. */
  private clearSession(): void {
    this.store.removeItem(this.USER_KEY);
    this.store.removeItem(this.LEGACY_EXPIRY_KEY);
    this.store.removeItem(this.HORS_LIGNE_KEY);
    this.store.removeItem(this.IDENTIFIANT_KEY);
    this.store.removeItem(this.ACTIVITY_KEY);
    this.dernierEnregistrementActivite = 0;
    // Dernière page visitée (RestaurationRouteService) : ne pas la rouvrir pour la session suivante.
    this.store.removeItem('csu_derniere_route');
    if (this.reconnexionRequise$.value) this.reconnexionRequise$.next(false);
  }
}
