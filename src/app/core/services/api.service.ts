import { Injectable } from '@angular/core';
import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { Observable, of, concat, EMPTY, asapScheduler } from 'rxjs';
import { tap, catchError, distinctUntilChanged, observeOn, shareReplay, finalize, timeout } from 'rxjs/operators';
import { ARRIERE_PLAN, SKIP_LOADING } from '../interceptors/loading.interceptor';

/**
 * Durée pendant laquelle une réponse est resservie telle quelle, SANS requête : passer d'un
 * écran à l'autre puis revenir n'interroge pas le serveur à chaque fois. Au-delà, la donnée
 * en cache s'affiche quand même tout de suite et se rafraîchit en silence, jusqu'à
 * `EXPIRATION_CACHE_MS`.
 */
const FRAICHEUR_MS = 60_000;
/** Durée de vie maximale d'une entrée en cache GET standard (15 min) avant purge forcée. */
const EXPIRATION_CACHE_MS = 15 * 60 * 1000;
/** Durée de vie maximale d'une entrée `cacheFirst` (30 min) pour éviter tout cache infini. */
const EXPIRATION_CACHE_FIRST_MS = 30 * 60 * 1000;

interface EntreeCache {
  donnees: unknown;
  /** Date de réception (ms) : sert à juger la fraîcheur. */
  recueLe: number;
}

@Injectable({
  providedIn: 'root'
})
export class ApiService {
  private baseUrl = environment.apiUrl;

  /**
   * Cache mémoire des réponses GET (clé = URL complète).
   *
   * - Reçue il y a moins de `FRAICHEUR_MS` : resservie sans requête.
   * - Plus ancienne : « stale-while-revalidate » — renvoyée immédiatement (navigation
   *   fluide, sans rechargement visible) puis rafraîchie en arrière-plan, en silence.
   * Le cache est vidé dès qu'une modification (POST/PUT/DELETE) a lieu, ainsi qu'au
   * login/logout : on ne revoit jamais une donnée rendue périmée par sa propre action.
   */
  private cache = new Map<string, EntreeCache>();

  /**
   * Requêtes GET en cours, par URL. Si plusieurs composants demandent la même donnée
   * « en même temps » (avant la 1ère réponse), ils partagent la MÊME requête réseau
   * au lieu d'en déclencher plusieurs (ex: dashboard régional + service de comptage
   * qui chargent /factures simultanément).
   */
  private inFlight = new Map<string, Observable<unknown>>();

  constructor(private http: HttpClient) {}

  /**
   * GET mis en cache pour tout le projet (médicaments, factures, etc.).
   * Donnée récente (< `FRAICHEUR_MS`) : renvoyée sans requête. Plus ancienne : renvoyée
   * immédiatement puis rafraîchie en arrière-plan. Les requêtes simultanées sur la
   * même URL sont mutualisées (une seule requête réseau).
   * @param opts.skipLoading masque la barre de chargement globale (ex: autocomplétion).
   * @param opts.cacheFirst sert la valeur en cache SANS revalider (idéal pour les données
   *   de référence quasi-statiques comme les médicaments → vraiment « chargé une seule fois »).
   * @param opts.arrierePlan ne retient pas l'affichage de la page (compteurs, contenus qui ont
   *   leur propre indicateur de chargement) — voir `ARRIERE_PLAN`.
   */
  get<T>(path: string, opts?: { skipLoading?: boolean; cacheFirst?: boolean; arrierePlan?: boolean; fresh?: boolean; params?: HttpParams | Record<string, string | number | boolean> }): Observable<T> {
    this.purgerCacheExpire();
    let url = `${this.baseUrl}${path}`;
    if (opts?.params) {
      const qs = opts.params instanceof HttpParams
        ? opts.params.toString()
        : new HttpParams({ fromObject: opts.params }).toString();
      if (qs) {
        url += (url.includes('?') ? '&' : '?') + qs;
      }
    }
    const maxAge = opts?.cacheFirst ? EXPIRATION_CACHE_FIRST_MS : EXPIRATION_CACHE_MS;
    let entree = opts?.fresh ? undefined : this.cache.get(url);
    if (entree && Date.now() - entree.recueLe >= maxAge) {
      this.cache.delete(url);
      entree = undefined;
    }
    const hasCache = entree !== undefined;

    // Cache-first : on renvoie le cache tel quel tant qu'il n'a pas expiré.
    if (hasCache && opts?.cacheFirst) {
      return of(entree!.donnees as T);
    }

    // Donnée récente : resservie sans requête. Émission asynchrone, comme plus bas.
    if (hasCache && Date.now() - entree!.recueLe < FRAICHEUR_MS) {
      return of(entree!.donnees as T).pipe(observeOn(asapScheduler));
    }

    const fresh$ = this.fetch<T>(url, hasCache, opts?.skipLoading === true, opts?.arrierePlan === true);

    if (!hasCache) {
      return fresh$;
    }

    const cached = entree!.donnees as T;
    return concat(
      of(cached),
      // Échec réseau ou serveur temporaire : on conserve le cache encore valide ;
      // en revanche une erreur d'authentification (401/403) purge le cache et remonte.
      fresh$.pipe(catchError(err => {
        if (err?.status === 401 || err?.status === 403) {
          this.cache.delete(url);
          throw err;
        }
        return EMPTY;
      }))
    ).pipe(
      // Émissions asynchrones (micro-tâche) : la donnée en cache arrive après le cycle
      // de rendu initial, donc les @ViewChild (paginator, tri…) sont déjà disponibles.
      observeOn(asapScheduler),
      // On ne ré-émet la version fraîche que si elle diffère réellement du cache.
      distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b))
    );
  }

  /** Supprime toutes les entrées dont la durée de vie maximale est dépassée. */
  purgerCacheExpire(): void {
    const maintenant = Date.now();
    for (const [key, entry] of this.cache.entries()) {
      if (maintenant - entry.recueLe >= EXPIRATION_CACHE_FIRST_MS) {
        this.cache.delete(key);
      }
    }
  }

  /** Requête réseau réelle, avec mutualisation des appels concurrents (in-flight). */
  private fetch<T>(url: string, hasCache: boolean, skipLoading: boolean, arrierePlan: boolean): Observable<T> {
    const existing = this.inFlight.get(url);
    if (existing) {
      return existing as Observable<T>;
    }
    // Revalidation silencieuse si on sert déjà du cache, ou si l'appelant le demande.
    // Le cache étant déjà affiché, sa revalidation ne retient pas non plus l'affichage de la page.
    const context = new HttpContext()
      .set(SKIP_LOADING, hasCache || skipLoading)
      .set(ARRIERE_PLAN, hasCache || arrierePlan);
    const request$ = this.http
      .get<T>(url, { context })
      .pipe(
        timeout(25_000),
        tap(data => this.cache.set(url, { donnees: data, recueLe: Date.now() })),
        finalize(() => this.inFlight.delete(url)),
        shareReplay(1)
      );
    this.inFlight.set(url, request$ as Observable<unknown>);
    return request$;
  }

  /** `silencieux` : envoi en arrière-plan (synchronisation hors ligne), sans le voile de chargement. */
  post<T>(path: string, body: any, options?: { silencieux?: boolean }): Observable<T> {
    const silencieux = !!options?.silencieux;
    return this.http.post<T>(`${this.baseUrl}${path}`, body,
      { context: new HttpContext().set(SKIP_LOADING, silencieux).set(ARRIERE_PLAN, silencieux) }).pipe(
      timeout(30_000),
      tap(() => this.invalidateCache())
    );
  }

  put<T>(path: string, body: any): Observable<T> {
    return this.http.put<T>(`${this.baseUrl}${path}`, body).pipe(
      timeout(30_000),
      tap(() => this.invalidateCache())
    );
  }

  delete<T>(path: string): Observable<T> {
    return this.http.delete<T>(`${this.baseUrl}${path}`).pipe(
      timeout(30_000),
      tap(() => this.invalidateCache())
    );
  }

  getBlob(path: string, opts?: { arrierePlan?: boolean }): Observable<Blob> {
    // Exports / téléchargements : jamais mis en cache, toujours frais.
    return this.http.get(`${this.baseUrl}${path}`, {
      responseType: 'blob',
      context: new HttpContext().set(ARRIERE_PLAN, !!opts?.arrierePlan)
    });
  }

  /** Export généré à partir d'une sélection envoyée dans le corps (ex. ids filtrés à l'écran). Lecture seule : cache intact. */
  postBlob(path: string, body: unknown): Observable<Blob> {
    return this.http.post(`${this.baseUrl}${path}`, body, { responseType: 'blob' });
  }

  /** Vide tout le cache GET (après une modification, ou au changement de session). */
  invalidateCache(): void {
    this.cache.clear();
  }

  /** Vide uniquement les entrées de cache dont l'URL commence par ce chemin (ex: '/medicaments'). */
  invalidate(pathFragment: string): void {
    const prefix = `${this.baseUrl}${pathFragment}`;
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }
}
