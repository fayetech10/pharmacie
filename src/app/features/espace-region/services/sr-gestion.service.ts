import { Injectable } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { BehaviorSubject, Observable, of, forkJoin, ReplaySubject } from 'rxjs';
import { catchError, map, tap } from 'rxjs/operators';
import { ApiService } from '../../../core/services/api.service';
import { UserService } from '../../../core/services/user.service';
import { StructureService } from '../../../core/services/structure.service';
import { DistrictService } from '../../../core/services/district.service';
import { PharmacieService } from '../../../core/services/pharmacie.service';
import { FactureService } from '../../../core/services/facture.service';
import { AuthService } from '../../../core/services/auth.service';
import { FactureEventsService } from '../../../core/services/facture-events.service';
import { User, Role } from '../../../core/models/user.model';
import { FactureStructure, DossierPatient, LigneFactureStructure, StructureSanitaire, typeEffectifStructure } from '../../../core/models/structure.model';
import { Facture, LigneFacture, StatutFacture } from '../../../core/models/facture.model';
import { Regime } from '../../../core/models/bcsu.model';
import { tauxSencsuPoste } from '../../espace-poste/poste-facturation';
import { District } from '../../../core/models/referentiel.model';
import { Pharmacie } from '../../../core/models/pharmacie.model';

export type StatutTraitementSR = 'A_TRAITER' | 'EN_COURS_SR' | 'VALIDEE_SR' | 'REJETEE_SR' | 'ENVOYEE_NC';

export interface ControleurSR {
  id: string;
  nom: string;
  prenom: string;
  email: string;
  username: string;
  telephone?: string;
  actif: boolean;
  role: Role;
  dateCreation: string;
  motDePasseTemp?: string;
}


export interface SuiviNavContext {
  vueMode: 'LISTE' | 'POSTES' | 'FACTURES' | 'PATIENTS';
  annee: number;
  moisSuivi: number;
  districtSelectionne: DistrictEnregistrementRow | null;
  postesDuDistrict: PostePolariseRow[];
  posteSelectionne: PostePolariseRow | null;
  prestataireSelectionne: (StructureEnregistrementRow | PharmacieEnregistrementRow | PostePolariseRow) | null;
  facturesDuPrestataire: FactureAssigneeResume[];
  factureSelectionnee: FactureAssigneeResume | null;
  patientsDeLaFacture: any[];
}

export interface PatientDetailSuiviResult {
  patient: any | null;
  facture: FactureAssigneeResume | null;
  districtNom: string;
  posteNom: string;
}
export interface FactureAssigneeResume {
  id: string;
  numero: string;
  typeEtablissement: 'STRUCTURE' | 'PHARMACIE';
  etablissementId: string;
  etablissementCode?: string;
  etablissementNom: string;
  regionId?: string;
  typeStructure?: string; // EPS, CS, PS, PHARMACIE
  districtId?: string;
  districtNom?: string;
  posteId?: string;
  regime: string;
  mois: number;
  annee: number;
  montantTotal: number;
  montantSencsu: number;
  nombreBeneficiaires: number;
  statut: string; // A_TRAITER, EN_COURS_SR, VALIDEE_SR, REJETEE_SR, ENVOYEE_NC
  controleurId?: string;
  controleurNom?: string;
  dateAssignation?: string;
  receptionPhysiqueParId?: string;
  receptionPhysiqueParNom?: string;
  receptionPhysiqueLe?: string;
  /** Date et heure de la dernière saisie ou modification de la facture. */
  derniereSaisie?: string;
  commentaireRejet?: string;
  factureOrigine?: FactureStructure | Facture;
  /** Résumé anonyme d'une facture encore en brouillon, fourni par /suivi-saisies. */
  resumeSeul?: boolean;
}

/** Agrégat anonyme d'une facture, utilisé pour rendre les brouillons visibles au suivi. */
interface FactureSaisieSuivi {
  factureId: string;
  numero: string;
  structureSanitaireId: string;
  mois: number;
  annee: number;
  regime: string;
  statut: string;
  nombreBeneficiaires: number;
  montantTotal: number;
  montantSencsu: number;
  derniereSaisie?: string;
}

export interface StatsRegimeSR {
  regime: string;
  codeRegime: string;
  libelle: string;
  couleur: string;
  montantFacture: number;
  montantSencsuTotal: number;
  /** Part SEN-CSU des factures validées par le SR, transmises au NC ou payées. */
  montantSencsuTraite: number;
  /** Part SEN-CSU restant à valider/transmettre pour la période choisie. */
  montantSencsuEnAttente: number;
  nombreBeneficiaires: number;
  nombreFactures: number;
}

export interface MontantMensuelSR {
  mois: number;
  montantFacture: number;
  nombreFactures: number;
}

export interface TableauDeBordSR {
  statsRegimes: StatsRegimeSR[];
  montantsMensuels: MontantMensuelSR[];
}

export interface StructureEnregistrementRow {
  id: string;
  code: string;
  nom: string;
  type: string; // EPS, CS, PS
  districtNom: string;
  bcsuNom: string;
  actif: boolean;
  saisieActive: boolean;
  factureEnvoyeePeriode: boolean;
  statutSuiviPeriode: 'A_SAISIR' | 'EN_COURS' | 'A_CORRIGER' | 'ENVOYEE';
  nombreFactures: number;
  montantTotal: number;
  nombreBeneficiaires: number;
  dernierMoisSaisi?: string;
}

export interface DistrictEnregistrementRow {
  id: string;
  code: string;
  nom: string;
  nombrePostes: number;
  nombrePostesAvecSaisie: number;
  nombrePostesSaisisAujourdhui: number;
  nombreFactures: number;
  nombreBeneficiaires: number;
  montantTotal: number;
  derniereSaisie?: string;
  statutSuiviPeriode: 'A_SAISIR' | 'EN_COURS' | 'A_CORRIGER' | 'ENVOYEE';
}

export interface PostePolariseRow {
  id: string;
  code: string;
  nom: string;
  districtId: string;
  districtNom: string;
  type: string; // 'PS' ou 'CS'
  actif: boolean;
  saisieActive: boolean;
  saisieAujourdhui: boolean;
  factureEnvoyeePeriode: boolean;
  statutSuiviPeriode: 'A_SAISIR' | 'EN_COURS' | 'A_CORRIGER' | 'ENVOYEE';
  nombreFactures: number;
  montantTotal: number;
  montantSencsu: number;
  nombreBeneficiaires: number;
  statutsFactures: string[];
  dernierMoisSaisi?: string;
  regimesDisponibles: string[];
}

export interface PharmacieEnregistrementRow {
  id: string;
  code: string;
  nom: string;
  ville: string;
  telephone: string;
  actif: boolean;
  saisieActive: boolean;
  factureEnvoyeePeriode: boolean;
  statutSuiviPeriode: 'A_SAISIR' | 'EN_COURS' | 'A_CORRIGER' | 'ENVOYEE';
  nombreFactures: number;
  montantTotal: number;
  nombreBeneficiaires: number;
  dernierMoisSaisi?: string;
}

export interface SuiviBcsuRow {
  bcsuId: string;
  bcsuNom: string;
  responsableNom: string;
  nombreStructures: number;
  nombreFactures: number;
  montantFacture: number;
  montantPaye: number;
  resteAPayer: number;
  tauxPaiement: number;
  nombreBeneficiaires: number;
}

@Injectable({
  providedIn: 'root'
})
export class SrGestionService {
  private readonly STORAGE_FACTURES_STATE_KEY = 'csu_sr_factures_state_thies';

  readonly REGIMES_LIST = [
    { code: 'CONTRIBUTIF', libelle: 'Classique / Contributif (BSF, Mutuelles)', couleur: 'emerald' },
    { code: 'ENFANTS_MOINS_5_ANS', libelle: 'Gratuité Enfants < 5 ans', couleur: 'blue' },
    { code: 'PLAN_SESAME', libelle: 'Plan Sésame (60 ans et plus)', couleur: 'amber' },
    { code: 'CESARIENNE', libelle: 'Maternité sans risque / Césarienne', couleur: 'purple' },
    { code: 'DIALYSE', libelle: 'Prise en charge Dialyse', couleur: 'rose' }
  ];

  private controleurs$ = new BehaviorSubject<ControleurSR[]>([]);
  public controleursObservable = this.controleurs$.asObservable();
  /** Vrai après le premier chargement serveur, y compris si aucun contrôleur n'existe. */
  public controleursCharges$ = new BehaviorSubject(false);

  constructor(
    private api: ApiService,
    private userService: UserService,
    private structureService: StructureService,
    private districtService: DistrictService,
    private pharmacieService: PharmacieService,
    private factureService: FactureService,
    private auth: AuthService,
    private factureEvents: FactureEventsService,
    private snackBar: MatSnackBar
  ) {
    this.initialiserControleurs();
  }

  // =========================================================================
  // GESTION DES CONTRÔLEURS SR (CONNEXION BACKEND + CACHE LOCAL)
  // =========================================================================

  private initialiserControleurs(): void {
    const list: ControleurSR[] = [];
    this.controleurs$.next(list);
    this.userService.getAll().pipe(
      catchError(() => of([]))
    ).subscribe((users: User[]) => {
      const mapped: ControleurSR[] = (users || []).filter((u): u is User & { id: string } =>
        !!u.id && u.role === Role.CONTROLEUR
      ).map(u => ({
        id: u.id,
        nom: u.nom,
        prenom: u.prenom,
        email: u.email,
        username: u.username || u.email.split('@')[0],
        telephone: u.telephone,
        actif: u.actif !== false,
        role: u.role,
        dateCreation: (u as any).createdAt ? String((u as any).createdAt).substring(0, 10) : ''
      }));
      this.controleurs$.next(mapped);
      this.controleursCharges$.next(true);
    });
  }

  getControleurs(): ControleurSR[] {
    return this.controleurs$.value;
  }

  getControleursActifs(): ControleurSR[] {
    return this.controleurs$.value.filter(c => c.actif);
  }

  creerControleur(data: { nom: string; prenom: string; email: string; telephone?: string }): Observable<ControleurSR> {
    const username = `${data.prenom.toLowerCase().replace(/[^a-z0-9]/g, '')}.${data.nom.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const mdpTemp = 'CSU-' + Math.random().toString(36).substring(2, 8).toUpperCase();
    const email = data.email || `${username}@sencsu.sn`;

    const nouveau: ControleurSR = {
      id: '',
      nom: data.nom,
      prenom: data.prenom,
      email,
      username,
      telephone: data.telephone,
      actif: true,
      role: Role.CONTROLEUR,
      dateCreation: new Date().toISOString().substring(0, 10),
      motDePasseTemp: mdpTemp
    };

    return this.userService.create({
      nom: data.nom,
      prenom: data.prenom,
      email: nouveau.email,
      username: nouveau.username,
      telephone: data.telephone,
      role: Role.CONTROLEUR,
      password: mdpTemp
    }).pipe(
      map(res => {
        if (!res?.utilisateur?.id) throw new Error('Le backend n’a pas retourné le contrôleur créé.');
        nouveau.id = res.utilisateur.id;
        nouveau.username = res.utilisateur.username || nouveau.username;
        nouveau.email = res.utilisateur.email || nouveau.email;
        if (res?.motDePasseTemporaire) {
          nouveau.motDePasseTemp = res.motDePasseTemporaire;
        }
        this.controleurs$.next([...this.controleurs$.value, nouveau]);
        return nouveau;
      })
    );
  }

  modifierControleur(id: string, modifs: Partial<ControleurSR>): void {
    const avant = this.controleurs$.value;
    const list = avant.map(c => c.id === id ? { ...c, ...modifs } : c);
    this.controleurs$.next(list);
    this.userService.update(id, modifs).subscribe({
      error: (err) => {
        // Mise à jour optimiste annulée : l'écran ne doit pas afficher ce que le serveur a refusé.
        this.controleurs$.next(avant);
        this.signalerEchec('Modification du contrôleur non enregistrée', err);
      }
    });
  }

  basculerActivationControleur(id: string): void {
    const avant = this.controleurs$.value;
    const target = avant.find(c => c.id === id);
    const nouvelEtat = target ? !target.actif : true;
    const list = avant.map(c => c.id === id ? { ...c, actif: nouvelEtat } : c);
    this.controleurs$.next(list);
    this.userService.basculerActivation(id, nouvelEtat).subscribe({
      error: (err) => {
        this.controleurs$.next(avant);
        this.signalerEchec(nouvelEtat ? 'Activation refusée' : 'Désactivation refusée', err);
      }
    });
  }

  /** Message d'échec serveur visible, au lieu d'une erreur avalée sans trace. */
  private signalerEchec(titre: string, err: any): void {
    const detail = err?.error?.message || err?.error?.erreur || err?.message || 'erreur inconnue';
    this.snackBar.open(`${titre} : ${detail}`, 'Fermer', { duration: 7000 });
  }

  reinitialiserMotDePasseControleur(id: string): Observable<string> {
    return this.userService.reinitialiserMotDePasse(id).pipe(
      map(res => {
        const mdp = res?.motDePasseTemporaire;
        if (!mdp) throw new Error('Le backend n’a pas retourné de nouveau mot de passe.');
        const list = this.controleurs$.value.map(c => c.id === id ? { ...c, motDePasseTemp: mdp } : c);
        this.controleurs$.next(list);
        return mdp;
      })
    );
  }

  // =========================================================================
  // GESTION DES FACTURES ET ASSIGNATIONS
  // =========================================================================

  private getFacturesState(): Record<string, {
    statut?: string;
    controleurId?: string;
    controleurNom?: string;
    reassigneManuellement?: boolean;
    dateAssignation?: string;
    commentaireRejet?: string;
    lignesRejetees?: Record<string, string>;
    patientsRejetes?: Record<string, string>;
    historique?: any[];
    supprimee?: boolean;
    numero?: string;
    mois?: number;
    annee?: number;
    regime?: string;
    montantTotal?: number;
    montantSencsu?: number;
    nombreBeneficiaires?: number;
    customPatients?: any[];
  }> {
    const raw = localStorage.getItem(this.STORAGE_FACTURES_STATE_KEY);
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  private setFacturesState(state: any): void {
    localStorage.setItem(this.STORAGE_FACTURES_STATE_KEY, JSON.stringify(state));
  }

  reassignerFacture(factureId: string, controleurId: string): void {
    const state = this.getFacturesState();
    const ctrl = this.getControleurs().find(c => c.id === controleurId);
    if (!ctrl) return;

    state[factureId] = {
      ...(state[factureId] || {}),
      controleurId: ctrl.id,
      controleurNom: `${ctrl.prenom} ${ctrl.nom}`,
      reassigneManuellement: true,
      dateAssignation: new Date().toISOString()
    };
    this.setFacturesState(state);
  }

  changerStatutFacture(
    factureId: string,
    nouveauStatut: StatutTraitementSR,
    options?: {
      motif?: string;
      rejetLigne?: { ligneKey: string; motif: string };
      rejetPatient?: { patientKey: string; motif: string };
      annulerRejetLigne?: string;
      annulerRejetPatient?: string;
      agentNom?: string;
      typeEtablissement?: 'STRUCTURE' | 'PHARMACIE';
    }
  ): Observable<boolean> {
    // Émet true quand le serveur a accepté (ou qu'aucun appel n'était nécessaire), false s'il
    // a refusé : l'état local est alors restauré. Pas besoin de s'abonner pour que l'appel parte.
    const resultat = new ReplaySubject<boolean>(1);
    const conclure = (ok: boolean) => { resultat.next(ok); resultat.complete(); };
    const state = this.getFacturesState();
    // Copie de l'état d'avant, restaurée si le serveur refuse la validation / le rejet :
    // sinon l'état local (prioritaire à l'affichage) montrerait un statut jamais enregistré.
    const etatAvant = state[factureId] ? JSON.parse(JSON.stringify(state[factureId])) : undefined;
    const cur = state[factureId] || {
      statut: 'A_TRAITER',
      controleurId: '',
      controleurNom: '',
      dateAssignation: new Date().toISOString()
    };

    cur.statut = nouveauStatut;
    if (options?.motif !== undefined) {
      cur.commentaireRejet = options.motif;
    }

    if (options?.rejetLigne) {
      cur.lignesRejetees = cur.lignesRejetees || {};
      cur.lignesRejetees[options.rejetLigne.ligneKey] = options.rejetLigne.motif;
    }
    if (options?.annulerRejetLigne && cur.lignesRejetees) {
      delete cur.lignesRejetees[options.annulerRejetLigne];
    }

    if (options?.rejetPatient) {
      cur.patientsRejetes = cur.patientsRejetes || {};
      cur.patientsRejetes[options.rejetPatient.patientKey] = options.rejetPatient.motif;
    }
    if (options?.annulerRejetPatient && cur.patientsRejetes) {
      delete cur.patientsRejetes[options.annulerRejetPatient];
    }

    cur.historique = cur.historique || [];
    cur.historique.push({
      date: new Date().toISOString(),
      statut: nouveauStatut,
      agentNom: options?.agentNom || this.auth.getCurrentUser()?.nom || cur.controleurNom || 'Service Régional',
      commentaire: options?.motif || `Facture passée au statut ${nouveauStatut}`
    });

    state[factureId] = cur;
    this.setFacturesState(state);

    // Synchronisation directe avec l'API backend
    const annulerSiRefus = (titre: string) => ({
      next: () => conclure(true),
      error: (err: any) => {
        const etat = this.getFacturesState();
        if (etatAvant) etat[factureId] = etatAvant; else delete etat[factureId];
        this.setFacturesState(etat);
        this.factureEvents.notifyChanged();
        this.signalerEchec(titre, err);
        conclure(false);
      }
    });
    if (nouveauStatut === 'VALIDEE_SR') {
      if (options?.typeEtablissement === 'PHARMACIE') {
        this.factureService.valider(factureId, { commentaire: options?.motif || 'Validation SR' })
          .subscribe(annulerSiRefus('Validation refusée par le serveur'));
      } else {
        this.structureService.validerFacture(factureId, options?.motif)
          .subscribe(annulerSiRefus('Validation refusée par le serveur'));
      }
    } else if (nouveauStatut === 'REJETEE_SR') {
      const motifRejet = options?.motif || 'Rejet par le Service Régional';
      if (options?.typeEtablissement === 'PHARMACIE') {
        this.factureService.rejeter(factureId, { commentaire: motifRejet })
          .subscribe(annulerSiRefus('Rejet refusé par le serveur'));
      } else {
        this.structureService.rejeterFacture(factureId, motifRejet)
          .subscribe(annulerSiRefus('Rejet refusé par le serveur'));
      }
    } else if (nouveauStatut === 'ENVOYEE_NC') {
      // Transmission au niveau central : étape serveur (VALIDEE_SR → ENVOYEE_NC) depuis le 07/12/2026.
      const appel$: Observable<unknown> = options?.typeEtablissement === 'PHARMACIE'
        ? this.factureService.transmettreAuCentral(factureId)
        : this.structureService.transmettreAuCentral(factureId);
      appel$.subscribe(annulerSiRefus('Transmission au niveau central refusée'));
    } else {
      conclure(true);
    }

    this.factureEvents.notifyChanged();
    return resultat.asObservable();
  }

  getFactureState(factureId: string) {
    const state = this.getFacturesState();
    return state[factureId];
  }

  // =========================================================================
  // DONNÉES RÉELLES DU BACKEND (STRUCTURES, PHARMACIES, FACTURES)
  // =========================================================================

  /**
   * Récupère toutes les factures réelles depuis le backend (/api/factures-structure et /api/factures).
   */
  getToutesFacturesResumes(
    inclureBrouillons = false,
    rechargerFactures = false,
    propagerErreurFacturesStructure = false
  ): Observable<FactureAssigneeResume[]> {
    const facturesStructures$ = this.structureService.getFactures({ fresh: rechargerFactures });
    const facturesPharmacies$ = this.factureService.getAll({ fresh: rechargerFactures });
    return forkJoin({
      facturesStructures: rechargerFactures || propagerErreurFacturesStructure
        ? facturesStructures$ : facturesStructures$.pipe(catchError(() => of([]))),
      facturesPharmacies: rechargerFactures ? facturesPharmacies$ : facturesPharmacies$.pipe(catchError(() => of([]))),
      structures: this.structureService.getStructures().pipe(catchError(() => of([]))),
      pharmacies: this.pharmacieService.getAll().pipe(catchError(() => of([]))),
      districts: this.districtService.getDistricts().pipe(catchError(() => of([])))
    }).pipe(
      map(({ facturesStructures, facturesPharmacies, structures, pharmacies, districts }) => {
        const structMap = new Map<string, StructureSanitaire>(structures.map(s => [s.id, s]));
        const pharmaMap = new Map<string, Pharmacie>(pharmacies.map(p => [p.id, p]));
        const districtMap = new Map<string, District>(districts.map(d => [d.id, d]));
        const result: FactureAssigneeResume[] = [];

        // 1. Factures des structures de soins réelles
        for (const fs of (facturesStructures || [])) {
          if (!fs || (!inclureBrouillons && fs.statut === StatutFacture.BROUILLON)) continue;
          const fsAny = fs as any;
          const struct = fs.structureSanitaireId ? structMap.get(fs.structureSanitaireId) : undefined;
          const dist = (fsAny.districtId ? districtMap.get(fsAny.districtId) : undefined)
                    || (struct?.districtId ? districtMap.get(struct.districtId) : undefined);
          const nbBen = (fs.dossiers && fs.dossiers.length > 0)
            ? fs.dossiers.length
            : ((fs.lignes && fs.lignes.length > 0)
              ? new Set(fs.lignes.map((l, index) => l.patientMatricule || l.patientNom || l.lettreGarantieNumero || `ligne-${index}`)).size
              : 0);

          result.push({
            id: fs.id,
            numero: fs.numero || `FAC-${fs.mois}${fs.annee}`,
            typeEtablissement: 'STRUCTURE',
            etablissementId: fs.structureSanitaireId || struct?.id || '',
            etablissementCode: struct?.code || fs.structureSanitaireId,
            etablissementNom: fs.structureNom || struct?.nom || '',
            regionId: fs.regionId || struct?.regionId,
            typeStructure: fs.typeStructure || struct?.typeStructure || '',
            districtId: fsAny.districtId || struct?.districtId,
            districtNom: fsAny.districtNom || dist?.nom || '',
            posteId: (fs.typeStructure === 'PS' || struct?.typeStructure === 'PS') ? (fs.structureSanitaireId || struct?.id) : undefined,
            regime: fs.regime ? String(fs.regime) : '',
            mois: fs.mois,
            annee: fs.annee,
            montantTotal: fs.montantTotal || 0,
            montantSencsu: fs.montantTotalSencsu || 0,
            nombreBeneficiaires: nbBen,
            // Côté backend, ENVOYEE désigne une facture reçue par le SR ; dans le
            // tableau de suivi SR, cette étape est libellée A_TRAITER.
            statut: this.statutPourSuiviSR(String(fs.statut || '')),
            controleurId: fs.controleurId,
            controleurNom: fs.controleurNom,
            dateAssignation: fs.dateAssignation ? String(fs.dateAssignation) : undefined,
            receptionPhysiqueParId: fs.receptionPhysiqueParId,
            receptionPhysiqueParNom: fs.receptionPhysiqueParNom,
            receptionPhysiqueLe: fs.receptionPhysiqueLe,
            derniereSaisie: fs.updatedAt || fs.createdAt,
            commentaireRejet: fs.commentaireRejet,
            factureOrigine: fs
          });
        }

        // 2. Factures des officines de pharmacie réelles
        for (const fp of (facturesPharmacies || [])) {
          if (!fp || (!inclureBrouillons && fp.statut === StatutFacture.BROUILLON)) continue;
          const pharma = fp.pharmacieId ? pharmaMap.get(fp.pharmacieId) : undefined;
          const nbBen = (fp.lignes && fp.lignes.length > 0)
            ? new Set(fp.lignes.map((l, index) => l.patientMatricule || l.patientNomPrenom || `ligne-${index}`)).size
            : 0;

          result.push({
            id: fp.id,
            numero: `PH-${fp.annee}-${String(fp.mois).padStart(2, '0')}-${fp.id.substring(0, 5)}`,
            typeEtablissement: 'PHARMACIE',
            etablissementId: fp.pharmacieId || pharma?.id || '',
            etablissementCode: pharma?.code || fp.pharmacieId,
            etablissementNom: fp.pharmacieNom || pharma?.nom || '',
            regionId: fp.regionId || pharma?.regionId,
            typeStructure: 'PHARMACIE',
            districtNom: pharma?.adresse || '',
            regime: 'CONTRIBUTIF',
            mois: fp.mois,
            annee: fp.annee,
            montantTotal: fp.montantTotal || 0,
            montantSencsu: (fp as any).montantSencsu ?? Math.round((fp.montantTotal || 0) * 0.5),
            nombreBeneficiaires: nbBen,
            statut: this.statutPourSuiviSR(String(fp.statut || '')),
            controleurId: fp.controleurId,
            controleurNom: fp.controleurNom,
            dateAssignation: fp.dateAssignation ? String(fp.dateAssignation) : undefined,
            receptionPhysiqueParId: fp.receptionPhysiqueParId,
            receptionPhysiqueParNom: fp.receptionPhysiqueParNom,
            receptionPhysiqueLe: fp.receptionPhysiqueLe,
            derniereSaisie: fp.updatedAt || fp.createdAt,
            commentaireRejet: fp.commentaireRejet,
            factureOrigine: fp
          });
        }

        const state = this.getFacturesState();
        return result
          .filter(f => !state[f.id]?.supprimee)
          .map(f => {
            const s = state[f.id];
            if (!s) return f;
            return {
              ...f,
              numero: s.numero ?? f.numero,
              mois: s.mois ?? f.mois,
              annee: s.annee ?? f.annee,
              regime: s.regime ?? f.regime,
              // Le statut du serveur fait foi : l'état local ne garde que « En cours SR »
              // (prise en main, propre à cet écran) tant que le serveur la dit « À traiter ».
              // Avant, un statut local périmé masquait les décisions du central.
              statut: s.statut === 'EN_COURS_SR' && f.statut === 'A_TRAITER' ? s.statut : f.statut,
              montantTotal: s.montantTotal ?? f.montantTotal,
              montantSencsu: s.montantSencsu ?? f.montantSencsu,
              nombreBeneficiaires: s.nombreBeneficiaires ?? f.nombreBeneficiaires
            };
          });
      })
    );
  }

  private statutPourSuiviSR(statut: string): string {
    return statut === 'ENVOYEE' ? 'A_TRAITER' : statut;
  }

  /**
   * Calcule les agrégats réels du Tableau de bord à partir des factures du backend
   */
  calculerTableauDeBord(filtres: { annee: number; trimestre?: number; mois?: number }): Observable<TableauDeBordSR> {
    return this.getToutesFacturesResumes().pipe(
      map(factures => {
        const filtrees = factures.filter(f => {
          if (f.annee !== filtres.annee) return false;
          if (filtres.mois && f.mois !== filtres.mois) return false;
          if (filtres.trimestre) {
            const m = f.mois;
            const t = filtres.trimestre;
            if (t === 1 && (m < 1 || m > 3)) return false;
            if (t === 2 && (m < 4 || m > 6)) return false;
            if (t === 3 && (m < 7 || m > 9)) return false;
            if (t === 4 && (m < 10 || m > 12)) return false;
          }
          return true;
        });

        const statsRegimes = this.REGIMES_LIST.map(r => {
          const fDuRegime = filtrees.filter(f => f.regime === r.code);
          const montantFacture = fDuRegime.reduce((s, f) => s + f.montantTotal, 0);
          const montantSencsuTotal = fDuRegime.reduce((s, f) => s + f.montantSencsu, 0);
          const montantSencsuTraite = fDuRegime
            .filter(f => f.statut === 'VALIDEE_SR' || f.statut === 'ENVOYEE_NC' || f.statut === 'PAYEE')
            .reduce((s, f) => s + f.montantSencsu, 0);
          const nombreBeneficiaires = fDuRegime.reduce((s, f) => s + f.nombreBeneficiaires, 0);

          return {
            regime: r.code,
            codeRegime: r.code,
            libelle: r.libelle,
            couleur: r.couleur,
            montantFacture,
            montantSencsuTotal,
            montantSencsuTraite,
            montantSencsuEnAttente: Math.max(0, montantSencsuTotal - montantSencsuTraite),
            nombreBeneficiaires,
            nombreFactures: fDuRegime.length
          };
        });

        const moisAffiches = filtres.mois
          ? [filtres.mois]
          : filtres.trimestre
            ? Array.from({ length: 3 }, (_, index) => (filtres.trimestre! - 1) * 3 + index + 1)
            : Array.from({ length: 12 }, (_, index) => index + 1);
        const montantsMensuels = moisAffiches.map(mois => {
          const facturesDuMois = filtrees.filter(f => f.mois === mois);
          return {
            mois,
            montantFacture: facturesDuMois.reduce((total, facture) => total + facture.montantTotal, 0),
            nombreFactures: facturesDuMois.length
          };
        });

        return { statsRegimes, montantsMensuels };
      })
    );
  }

  /**
   * Suivi d'enregistrement réel basé sur les structures et officines du backend
   */
  getSuiviEnregistrement(annee = new Date().getFullYear(), mois?: number, trimestre?: number,
    facturesChargees$?: Observable<FactureAssigneeResume[]>): Observable<{
    districts: DistrictEnregistrementRow[];
    structures: StructureEnregistrementRow[];
    pharmacies: PharmacieEnregistrementRow[];
  }> {
    return forkJoin({
      structures: this.structureService.getStructures(),
      pharmacies: this.pharmacieService.getAll(),
      districts: this.districtService.getDistricts(),
      factures: facturesChargees$ || this.getToutesFacturesResumes(true, false),
      saisies: this.getSaisiesPourSuivi(annee, mois, trimestre),
      saisiesAujourdhui: this.getSaisiesPourSuivi(new Date().getFullYear(), undefined, undefined, this.dateLocaleDuJour())
    }).pipe(
      map(({ structures, pharmacies, districts, factures, saisies, saisiesAujourdhui }) => {
        const districtMap = new Map<string, District>(districts.map(d => [d.id, d]));

        // Indexation O(1) des saisies filtrées par structure
        const anneeCible = Number(annee);
        const moisCible = mois !== undefined ? Number(mois) : undefined;
        const saisiesParStructure = new Map<string, FactureSaisieSuivi[]>();
        for (const f of (saisies || [])) {
          if (Number(f.annee) === anneeCible &&
              (moisCible === undefined || Number(f.mois) === moisCible) &&
              (trimestre === undefined || Math.ceil(Number(f.mois) / 3) === trimestre)) {
            let list = saisiesParStructure.get(f.structureSanitaireId);
            if (!list) {
              list = [];
              saisiesParStructure.set(f.structureSanitaireId, list);
            }
            list.push(f);
          }
        }

        // Set O(1) des structures ayant saisi aujourd'hui
        const structuresSaisiesAujourdhui = new Set<string>((saisiesAujourdhui || []).map(f => f.structureSanitaireId));

        // Indexation O(1) des factures de pharmacies par pharmacieId
        const facturesPharmacieParId = new Map<string, FactureAssigneeResume[]>();
        for (const f of (factures || [])) {
          if (f.typeEtablissement === 'PHARMACIE' &&
              Number(f.annee) === anneeCible &&
              (moisCible === undefined || Number(f.mois) === moisCible) &&
              (trimestre === undefined || Math.ceil(Number(f.mois) / 3) === trimestre)) {
            let list = facturesPharmacieParId.get(f.etablissementId);
            if (!list) {
              list = [];
              facturesPharmacieParId.set(f.etablissementId, list);
            }
            list.push(f);
          }
        }

        // Vue agrégée par district
        const districtRows: DistrictEnregistrementRow[] = (districts || []).filter(d => d.actif !== false).map(d => {
          const structuresDuDistrict = structures.filter(s => s.districtId === d.id);
          const idsStructuresDuDistrict = new Set(structuresDuDistrict.map(s => s.id));
          const postes = structures.filter(s => {
            const estPoste = typeEffectifStructure(s) === 'PS';
            const rattacheAuDistrict = s.districtId === d.id ||
              (!!s.structureRattachementId && idsStructuresDuDistrict.has(s.structureRattachementId));
            return estPoste && s.actif !== false && rattacheAuDistrict;
          });
          const saisiesPostes = postes.map(poste => saisiesParStructure.get(poste.id) || []);
          const nombrePostesAvecSaisie = saisiesPostes.filter(fs => fs.length > 0).length;
          const nombrePostesSaisisAujourdhui = postes.filter(poste => structuresSaisiesAujourdhui.has(poste.id)).length;
          const facturesPostes = saisiesPostes.flat();
          const contientRejet = facturesPostes.some(f => ['REJETEE_CS', 'REJETEE_SR', 'REJETEE_NC'].includes(f.statut));
          const tousEnvoyes = postes.length > 0 && saisiesPostes.every(fs => fs.length > 0 && fs.every(f =>
            f.statut !== 'BROUILLON' && !['REJETEE_CS', 'REJETEE_SR', 'REJETEE_NC'].includes(f.statut)
          ));
          const statutSuiviPeriode = contientRejet ? 'A_CORRIGER' : tousEnvoyes ? 'ENVOYEE' :
            nombrePostesAvecSaisie > 0 ? 'EN_COURS' : 'A_SAISIR';
          const derniereSaisie = facturesPostes.reduce<string | undefined>((max, f) => {
            if (!f.derniereSaisie) return max;
            const t = Date.parse(f.derniereSaisie);
            if (!Number.isFinite(t)) return max;
            if (!max) return f.derniereSaisie;
            return t > Date.parse(max) ? f.derniereSaisie : max;
          }, undefined);

          return {
            id: d.id,
            code: d.code || 'DS',
            nom: d.nom,
            nombrePostes: postes.length,
            nombrePostesAvecSaisie,
            nombrePostesSaisisAujourdhui,
            nombreFactures: facturesPostes.length,
            nombreBeneficiaires: facturesPostes.reduce((sum, f) => sum + f.nombreBeneficiaires, 0),
            montantTotal: facturesPostes.reduce((sum, f) => sum + f.montantTotal, 0),
            derniereSaisie,
            statutSuiviPeriode
          };
        });

        // 1. Structures réelles
        const structRows: StructureEnregistrementRow[] = (structures || []).map(s => {
          const dist = s.districtId ? districtMap.get(s.districtId) : undefined;
          const fSiennes = saisiesParStructure.get(s.id) || [];
          const hasSaisie = fSiennes.length > 0;
          const hasRejet = fSiennes.some(f => ['REJETEE_CS', 'REJETEE_SR', 'REJETEE_NC'].includes(f.statut));
          const hasEnvoi = fSiennes.some(f => f.statut !== 'BROUILLON' && !['REJETEE_CS', 'REJETEE_SR', 'REJETEE_NC'].includes(f.statut));
          const statutSuiviPeriode = hasRejet ? 'A_CORRIGER' : hasEnvoi ? 'ENVOYEE' : hasSaisie ? 'EN_COURS' : 'A_SAISIR';
          const dernierMois = hasSaisie ? Math.max(...fSiennes.map(f => f.mois)) : undefined;

          return {
            id: s.id,
            code: s.code || 'STR',
            nom: s.nom,
            type: typeEffectifStructure(s),
            districtNom: dist?.nom || 'District sanitaire',
            bcsuNom: 'BCSU Régional',
            actif: s.actif !== false,
            saisieActive: hasSaisie,
            factureEnvoyeePeriode: statutSuiviPeriode === 'ENVOYEE',
            statutSuiviPeriode,
            nombreFactures: fSiennes.length,
            montantTotal: fSiennes.reduce((sum, f) => sum + f.montantTotal, 0),
            nombreBeneficiaires: fSiennes.reduce((sum, f) => sum + f.nombreBeneficiaires, 0),
            dernierMoisSaisi: dernierMois ? `Mois ${dernierMois} / ${annee}` : 'Aucune'
          };
        });

        // 2. Pharmacies réelles
        const pharmaRows: PharmacieEnregistrementRow[] = (pharmacies || []).map(p => {
          const fSiennes = facturesPharmacieParId.get(p.id) || [];
          const hasSaisie = fSiennes.length > 0;
          const hasRejet = fSiennes.some(f => ['REJETEE_CS', 'REJETEE_SR', 'REJETEE_NC'].includes(f.statut));
          const hasEnvoi = fSiennes.some(f => f.statut !== 'BROUILLON' && !['REJETEE_CS', 'REJETEE_SR', 'REJETEE_NC'].includes(f.statut));
          const statutSuiviPeriode = hasRejet ? 'A_CORRIGER' : hasEnvoi ? 'ENVOYEE' : hasSaisie ? 'EN_COURS' : 'A_SAISIR';
          const dernierMois = hasSaisie ? Math.max(...fSiennes.map(f => f.mois)) : undefined;

          return {
            id: p.id,
            code: p.code || 'PH',
            nom: p.nom,
            ville: (p as any).ville || p.adresse || 'Thiès',
            telephone: p.telephone || '—',
            actif: p.actif !== false,
            saisieActive: hasSaisie,
            factureEnvoyeePeriode: statutSuiviPeriode === 'ENVOYEE',
            statutSuiviPeriode,
            nombreFactures: fSiennes.length,
            montantTotal: fSiennes.reduce((sum, f) => sum + f.montantTotal, 0),
            nombreBeneficiaires: fSiennes.reduce((sum, f) => sum + f.nombreBeneficiaires, 0),
            dernierMoisSaisi: dernierMois ? `Mois ${dernierMois} / ${annee}` : 'Aucune'
          };
        });

        return { districts: districtRows, structures: structRows, pharmacies: pharmaRows };
      })
    );
  }

  private getSaisiesPourSuivi(annee: number, mois?: number, trimestre?: number, jour?: string): Observable<FactureSaisieSuivi[]> {
    // Les brouillons changent depuis les postes (autre session) : bypass du cache GET de 60 s.
    const params = [`annee=${annee}`];
    if (mois !== undefined) params.push(`mois=${mois}`);
    if (trimestre !== undefined) params.push(`trimestre=${trimestre}`);
    if (jour) params.push(`jour=${encodeURIComponent(jour)}`);
    return this.api.get<FactureSaisieSuivi[]>(
      `/factures-structure/suivi-saisies?${params.join('&')}`,
      { skipLoading: true }
    );
  }

  /**
   * Résumés des factures brouillon des mois précédents des postes de la région courante,
   * enrichis avec le nom du poste et son district pour le tableau de bord régional.
   * Le mois en cours est exclu : un poste ne peut pas encore transmettre sa facture avant le mois suivant.
   */
  getFacturesPostesNonEnvoyees(annee: number): Observable<FactureAssigneeResume[]> {
    return forkJoin({
      saisies: this.getSaisiesPourSuivi(annee),
      structures: this.structureService.getStructures().pipe(catchError(() => of([]))),
      districts: this.districtService.getDistricts().pipe(catchError(() => of([])))
    }).pipe(map(({ saisies, structures, districts }) => {
      const structureMap = new Map<string, StructureSanitaire>(structures.map(structure => [structure.id, structure]));
      const districtMap = new Map<string, District>(districts.map(district => [district.id, district]));
      const maintenant = new Date();
      const anneeCourante = maintenant.getFullYear();
      const moisCourant = maintenant.getMonth() + 1;

      return (saisies || [])
        .filter(saisie => {
          if (saisie.statut !== 'BROUILLON') return false;
          const anneeSaisie = Number(saisie.annee);
          const moisSaisie = Number(saisie.mois);
          return anneeSaisie < anneeCourante || (anneeSaisie === anneeCourante && moisSaisie < moisCourant);
        })
        .flatMap(saisie => {
          const structure = structureMap.get(saisie.structureSanitaireId);
          if (!structure || typeEffectifStructure(structure) !== 'PS') return [];
          const district = structure.districtId ? districtMap.get(structure.districtId) : undefined;

          return [{
            id: saisie.factureId,
            numero: saisie.numero || `FAC-${saisie.mois}${saisie.annee}`,
            typeEtablissement: 'STRUCTURE' as const,
            etablissementId: structure.id,
            etablissementCode: structure.code || structure.id,
            etablissementNom: structure.nom || 'Poste de santé',
            regionId: structure.regionId,
            typeStructure: structure.typeStructure,
            districtId: structure.districtId,
            districtNom: district?.nom || '',
            posteId: structure.id,
            regime: String(saisie.regime || ''),
            mois: saisie.mois,
            annee: saisie.annee,
            montantTotal: saisie.montantTotal || 0,
            montantSencsu: saisie.montantSencsu || 0,
            nombreBeneficiaires: saisie.nombreBeneficiaires || 0,
            statut: saisie.statut,
            derniereSaisie: saisie.derniereSaisie,
            resumeSeul: true
          }];
        })
        .sort((a, b) => b.annee - a.annee || b.mois - a.mois || a.etablissementNom.localeCompare(b.etablissementNom, 'fr'));
    }));
  }

  private dateLocaleDuJour(): string {
    const parties = new Intl.DateTimeFormat('en', {
      timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const partie = (type: string) => parties.find(p => p.type === type)?.value || '';
    return `${partie('year')}-${partie('month')}-${partie('day')}`;
  }

  /**
   * Suivi BCSU réel
   */
  getSuiviBcsu(filtres: { annee: number; trimestre?: number; mois?: number }): Observable<SuiviBcsuRow[]> {
    return forkJoin({
      factures: this.getToutesFacturesResumes(),
      structures: this.structureService.getStructures().pipe(catchError(() => of([]))),
      bcsus: this.userService.getBcsu().pipe(catchError(() => of([])))
    }).pipe(map(({ factures, structures, bcsus }) => {
        const facturesPeriode = factures.filter(f => this.estDansPeriode(f, filtres));
        return bcsus.map(b => {
          const structuresDuBcsu = structures.filter(s => s.bcsuId === b.id);
          const idsStructures = new Set(structuresDuBcsu.map(s => s.id));
          const fDuBcsu = facturesPeriode.filter(f => idsStructures.has(f.etablissementId));
          const mFacture = fDuBcsu.reduce((s, f) => s + f.montantTotal, 0);
          const mPaye = fDuBcsu.filter(f => f.statut === 'VALIDEE_SR' || f.statut === 'ENVOYEE_NC' || f.statut === 'PAYEE').reduce((s, f) => s + f.montantSencsu, 0);
          const nbBen = fDuBcsu.reduce((s, f) => s + f.nombreBeneficiaires, 0);
          const tx = mFacture > 0 ? Math.round((mPaye / mFacture) * 100) : 0;

          return {
            bcsuId: b.id || '',
            bcsuNom: `${b.prenom} ${b.nom}`.trim(),
            responsableNom: `${b.prenom} ${b.nom}`.trim(),
            nombreStructures: structuresDuBcsu.length,
            nombreFactures: fDuBcsu.length,
            montantFacture: mFacture,
            montantPaye: mPaye,
            resteAPayer: Math.max(0, mFacture - mPaye),
            tauxPaiement: tx,
            nombreBeneficiaires: nbBen
          };
        });
    }));
  }

  private estDansPeriode(f: FactureAssigneeResume, filtres: { annee: number; trimestre?: number; mois?: number }): boolean {
    if (f.annee !== filtres.annee || (filtres.mois && f.mois !== filtres.mois)) return false;
    return !filtres.trimestre || Math.ceil(f.mois / 3) === filtres.trimestre;
  }

  /**
   * Récupère les postes polarisés réels d'un district
   */
  getPostesPolarises(districtId: string, annee = new Date().getFullYear(), mois?: number): Observable<PostePolariseRow[]> {
    return forkJoin({
      structures: this.structureService.getStructures().pipe(catchError(() => of([]))),
      districts: this.districtService.getDistricts().pipe(catchError(() => of([]))),
      saisies: this.getSaisiesPourSuivi(annee, mois).pipe(catchError(() => of([]))),
      factures: this.getToutesFacturesResumes(true, true).pipe(catchError(() => of([]))),
      saisiesAujourdhui: this.getSaisiesPourSuivi(new Date().getFullYear(), undefined, undefined, this.dateLocaleDuJour())
        .pipe(catchError(() => of([])))
    }).pipe(
      map(({ structures, districts, saisies, factures, saisiesAujourdhui }) => {
        const district = districts.find(d => d.id === districtId);
        const districtNom = district?.nom || 'District Sanitaire';

        const structuresDuDistrict = structures.filter(s => s.districtId === districtId);
        const idsStructuresDuDistrict = new Set(structuresDuDistrict.map(s => s.id));
        const postesSanitaires = structures.filter(s => {
          const type = typeEffectifStructure(s);
          const rattacheAuDistrict = s.districtId === districtId ||
            (type === 'PS' && !!s.structureRattachementId && idsStructuresDuDistrict.has(s.structureRattachementId));
          const estHopitalOuPoste = type === 'PS' || type === 'EPS';
          return rattacheAuDistrict && estHopitalOuPoste && s.actif !== false;
        });

        // Cette liste représente les données réellement enregistrées. Ne pas créer de
        // postes fictifs : leurs IDs ne peuvent correspondre à aucune facture backend.
        const definitions = postesSanitaires;

        // Utiliser les résumés des factures réelles en plus du flux de suivi des
        // saisies (qui inclut les brouillons). Cela garde les factures soumises
        // visibles pour les périodes historiques même si le résumé de suivi est incomplet.
        const anneeCible = Number(annee);
        const moisCible = mois !== undefined ? Number(mois) : undefined;
        const saisiesParId = new Map<string, FactureSaisieSuivi>();
        for (const f of (factures || [])) {
          if (f.typeEtablissement !== 'STRUCTURE' || Number(f.annee) !== anneeCible || (moisCible && Number(f.mois) !== moisCible)) continue;
          saisiesParId.set(f.id, {
            factureId: f.id,
            numero: f.numero,
            structureSanitaireId: f.etablissementId,
            mois: f.mois,
            annee: f.annee,
            regime: f.regime,
            statut: f.statut,
            nombreBeneficiaires: f.nombreBeneficiaires,
            montantTotal: f.montantTotal,
            montantSencsu: f.montantSencsu,
            derniereSaisie: f.derniereSaisie
          });
        }
        for (const f of (saisies || [])) {
          if (Number(f.annee) === anneeCible && (!moisCible || Number(f.mois) === moisCible)) {
            saisiesParId.set(f.factureId, f);
          }
        }

        // Indexation O(1) des saisies par structure
        const saisiesParStructure = new Map<string, FactureSaisieSuivi[]>();
        for (const f of saisiesParId.values()) {
          let list = saisiesParStructure.get(f.structureSanitaireId);
          if (!list) {
            list = [];
            saisiesParStructure.set(f.structureSanitaireId, list);
          }
          list.push(f);
        }
        const setSaisiesAujourdhui = new Set<string>((saisiesAujourdhui || []).map(f => f.structureSanitaireId));

        return definitions.map(def => {
          const fSiennes = saisiesParStructure.get(def.id) || [];
          const hasSaisie = fSiennes.length > 0;
          const hasRejet = fSiennes.some(f => ['REJETEE_CS', 'REJETEE_SR', 'REJETEE_NC'].includes(f.statut));
          const hasEnvoi = fSiennes.some(f => f.statut !== 'BROUILLON' && !['REJETEE_CS', 'REJETEE_SR', 'REJETEE_NC'].includes(f.statut));
          const statutSuiviPeriode = hasRejet ? 'A_CORRIGER' : hasEnvoi ? 'ENVOYEE' : hasSaisie ? 'EN_COURS' : 'A_SAISIR';
          const dernierMois = hasSaisie ? Math.max(...fSiennes.map(f => f.mois)) : undefined;
          const regimes = Array.from(new Set(fSiennes.map(f => f.regime)));

          return {
            id: def.id,
            code: def.code || 'PS',
            nom: def.nom,
            districtId: districtId,
            districtNom: districtNom,
            type: typeEffectifStructure(def),
            actif: true,
            saisieActive: hasSaisie,
            saisieAujourdhui: setSaisiesAujourdhui.has(def.id),
            factureEnvoyeePeriode: statutSuiviPeriode === 'ENVOYEE',
            statutSuiviPeriode,
            nombreFactures: fSiennes.length,
            montantTotal: fSiennes.reduce((s, f) => s + f.montantTotal, 0),
            montantSencsu: fSiennes.reduce((s, f) => s + f.montantSencsu, 0),
            nombreBeneficiaires: fSiennes.reduce((s, f) => s + f.nombreBeneficiaires, 0),
            statutsFactures: Array.from(new Set(fSiennes.map(f => f.statut))),
            dernierMoisSaisi: dernierMois ? `Mois ${dernierMois} / ${annee}` : 'Aucune',
            regimesDisponibles: regimes.length ? regimes : ['ENFANTS_MOINS_5_ANS', 'PLAN_SESAME', 'CONTRIBUTIF']
          };
        });
      })
    );
  }

  /**
   * Récupère en temps réel toutes les factures d'un prestataire
   */
  getFacturesParPrestataire(prestataireId: string, annee: number): Observable<FactureAssigneeResume[]> {
    const anneeCible = Number(annee);
    return forkJoin({
      factures: this.getToutesFacturesResumes(true, true),
      saisies: this.getSaisiesPourSuivi(anneeCible).pipe(catchError(() => of([]))),
      structures: this.structureService.getStructures().pipe(catchError(() => of([])))
    }).pipe(map(({ factures, saisies, structures }) => {
      const visibles = factures.filter(f => {
        const idEtablissement = f.typeEtablissement === 'STRUCTURE'
          ? (f.factureOrigine as FactureStructure | undefined)?.structureSanitaireId || f.etablissementId
          : f.etablissementId;
        return idEtablissement === prestataireId && Number(f.annee) === anneeCible;
      });
      const idsVisibles = new Set(visibles.map(f => f.id));
      const structure = structures.find(s => s.id === prestataireId);
      const brouillons = saisies
        .filter(f => f.structureSanitaireId === prestataireId && Number(f.annee) === anneeCible && f.statut === 'BROUILLON' && !idsVisibles.has(f.factureId))
        .map(f => ({
          id: f.factureId,
          numero: f.numero || `FAC-${f.mois}${f.annee}`,
          typeEtablissement: 'STRUCTURE' as const,
          etablissementId: prestataireId,
          etablissementCode: structure?.code || prestataireId,
          etablissementNom: structure?.nom || 'Poste de santé',
          typeStructure: structure?.typeStructure || 'PS',
          districtId: structure?.districtId,
          districtNom: '',
          posteId: prestataireId,
          regime: f.regime,
          mois: f.mois,
          annee: f.annee,
          montantTotal: f.montantTotal,
          montantSencsu: f.montantSencsu,
          nombreBeneficiaires: f.nombreBeneficiaires,
          statut: f.statut,
          derniereSaisie: f.derniereSaisie,
          resumeSeul: true
        }));
      return [...brouillons, ...visibles].sort((a, b) => {
        const derniereSaisieA = a.derniereSaisie ? Date.parse(a.derniereSaisie) : 0;
        const derniereSaisieB = b.derniereSaisie ? Date.parse(b.derniereSaisie) : 0;
        return (Number.isFinite(derniereSaisieB) ? derniereSaisieB : 0)
          - (Number.isFinite(derniereSaisieA) ? derniereSaisieA : 0)
          || b.annee - a.annee
          || b.mois - a.mois
          || a.regime.localeCompare(b.regime);
      });
    }));
  }

  /** Charge le contenu détaillé d'un brouillon de structure pour l'ouvrir depuis le suivi. */
  getFactureStructure(factureId: string): Observable<FactureStructure> {
    return this.structureService.getFacture(factureId);
  }

  /**
   * Récupère les patients réels et leurs prestations depuis l'objet facture backend
   */
  getPatientsPourFacture(fac: FactureAssigneeResume): any[] {
    const savedState = this.getFacturesState()[fac.id];
    if (savedState?.customPatients) {
      return savedState.customPatients;
    }

    // 1. Extraire les patients réels si factureOrigine est une FactureStructure
    if (fac.factureOrigine && fac.typeEtablissement === 'STRUCTURE') {
      const fs = fac.factureOrigine as FactureStructure;

      // Cas A : dossiers patients existants dans la facture backend
      if (fs.dossiers && fs.dossiers.length > 0) {
        const usedLineIndexes = new Set<number>();
        const patients = fs.dossiers.map(d => {
          const matchingLines = (fs.lignes || []).filter((l, idx) => {
            if (l.dossierId) {
              if (l.dossierId === d.id) {
                usedLineIndexes.add(idx);
                return true;
              }
              return false;
            }
            if (usedLineIndexes.has(idx)) return false;
            const matchMatricule = !!(l.patientMatricule && d.matricule && l.patientMatricule === d.matricule);
            const matchIdentite = !!(
              l.patientNom && d.nom &&
              l.patientPrenom && d.prenom &&
              l.patientNom.trim().toLowerCase() === d.nom.trim().toLowerCase() &&
              l.patientPrenom.trim().toLowerCase() === d.prenom.trim().toLowerCase() &&
              (!l.patientDateNaissance || !d.dateNaissance || l.patientDateNaissance === d.dateNaissance)
            );
            if (matchMatricule || matchIdentite) {
              usedLineIndexes.add(idx);
              return true;
            }
            return false;
          });

          const taux = tauxSencsuPoste(fs.regime, d.categorieCarte);
          const prestations = matchingLines.map((l, lIdx) => {
            const montant = l.montant || ((l.quantite || 1) * (l.prixUnitaire || 0));
            const montantSencsu = l.montantSencsu ?? Math.round(montant * taux);
            const montantBeneficiaire = l.montantBeneficiaire ?? Math.max(0, montant - montantSencsu);
            return {
              id: l.prestationId || `${d.id}-l${lIdx}`,
              ligneIndex: fs.lignes?.indexOf(l) ?? -1,
              dossierId: d.id,
              designation: l.designation,
              codeActe: l.codeActe || '',
              datePriseEnCharge: l.datePriseEnCharge || '',
              heurePriseEnCharge: l.heurePriseEnCharge || '',
              quantite: l.quantite || 1,
              prixUnitaire: l.prixUnitaire || 0,
              montant,
              montantSencsu,
              montantBeneficiaire,
              statutLigne: l.statutLigne || 'EN_ATTENTE',
              motifRejet: l.motifRejet,
              controleRegionLe: l.controleRegionLe,
              controleRegionPar: l.controleRegionPar
            };
          });

          const mntTotal = prestations.reduce((sum, p) => sum + p.montant, 0);
          const mntSencsu = prestations.reduce((sum, p) => sum + p.montantSencsu, 0);
          const mntBeneficiaire = prestations.reduce((sum, p) => sum + p.montantBeneficiaire, 0);

          return {
            id: d.id,
            nom: d.nom || '',
            prenom: d.prenom || '',
            matricule: d.matricule || '',
            cni: d.numeroCni || '',
            sexe: d.sexe || '',
            dateNaissance: d.dateNaissance || '',
            datePriseEnCharge: d.datePriseEnCharge || prestations[0]?.datePriseEnCharge || '',
            heurePriseEnCharge: d.heurePriseEnCharge || prestations[0]?.heurePriseEnCharge || '',
            createdAt: d.createdAt || '',
            telephone: d.telephone || matchingLines[0]?.patientTelephone || '',
            adresse: d.adresse || matchingLines[0]?.patientAdresse || '',
            numeroRegistre: d.numeroRegistre || matchingLines[0]?.numeroRegistre || '',
            lettreNumero: d.lettreGarantieNumero || matchingLines[0]?.lettreGarantieNumero || '',
            service: matchingLines[0]?.service || '',
            ircIra: matchingLines[0]?.ircIra || '',
            indicationCbt: matchingLines[0]?.indicationCbt || '',
            verificationCarte: d.verificationCarte || matchingLines[0]?.verificationCarte || '',
            categorieCarte: d.categorieCarte || '',
            etatCarte: d.etatCarte || '',
            dateDebutValiditeCarte: d.dateDebutValidite || '',
            dateFinValiditeCarte: d.dateFinValidite || '',
            mutuelle: d.mutuelle || '',
            typeAdhesion: d.typeAdhesion || '',
            tauxCouverture: d.tauxCouverture,
            statutDossier: d.statut || 'COMPLET',
            montantTotal: mntTotal,
            montantSencsu: mntSencsu,
            montantBeneficiaire: mntBeneficiaire,
            statutLigne: 'CONFORME',
            prestations,
            pieces: Array.isArray(d.pieces) ? d.pieces : [],
            documents: []
          };
        });
        return patients.reverse().sort((a, b) =>
          (b.createdAt || b.datePriseEnCharge || '').localeCompare(a.createdAt || a.datePriseEnCharge || '')
        );
      }

      // Cas B : reconstituer les patients depuis les lignes réelles
      if (fs.lignes && fs.lignes.length > 0) {
        const groups: Record<string, LigneFactureStructure[]> = {};
        fs.lignes.forEach((l, idx) => {
          const key = l.dossierId || l.patientMatricule || l.lettreGarantieNumero ||
            (l.patientNom
              ? `${l.patientNom.trim().toLowerCase()}|${(l.patientPrenom || '').trim().toLowerCase()}|${l.patientDateNaissance || ''}`
              : `p-${idx}`);
          if (!groups[key]) groups[key] = [];
          groups[key].push(l);
        });

        const patients = Object.entries(groups).map(([key, lines]) => {
          const first = lines[0];
          const taux = tauxSencsuPoste(fs.regime, (first as any).categorieCarte);
          const prestations = lines.map((l, lIdx) => {
            const montant = l.montant || ((l.quantite || 1) * (l.prixUnitaire || 0));
            const montantSencsu = l.montantSencsu ?? Math.round(montant * taux);
            const montantBeneficiaire = l.montantBeneficiaire ?? Math.max(0, montant - montantSencsu);
            return {
              id: l.prestationId || `${key}-l${lIdx}`,
              ligneIndex: fs.lignes?.indexOf(l) ?? -1,
              dossierId: key,
              designation: l.designation,
              codeActe: l.codeActe || '',
              datePriseEnCharge: l.datePriseEnCharge || '',
              heurePriseEnCharge: l.heurePriseEnCharge || '',
              quantite: l.quantite || 1,
              prixUnitaire: l.prixUnitaire || 0,
              montant,
              montantSencsu,
              montantBeneficiaire,
              statutLigne: l.statutLigne || 'EN_ATTENTE',
              motifRejet: l.motifRejet,
              controleRegionLe: l.controleRegionLe,
              controleRegionPar: l.controleRegionPar
            };
          });

          const mntTotal = prestations.reduce((sum, p) => sum + p.montant, 0);
          const mntSencsu = prestations.reduce((sum, p) => sum + p.montantSencsu, 0);
          const mntBeneficiaire = prestations.reduce((sum, p) => sum + p.montantBeneficiaire, 0);

          return {
            id: key,
            nom: first.patientNom || '',
            prenom: first.patientPrenom || '',
            matricule: first.patientMatricule || first.lettreGarantieNumero || '',
            cni: first.patientNumeroCni || '',
            sexe: first.patientSexe || '',
            dateNaissance: first.patientDateNaissance || '',
            datePriseEnCharge: first.datePriseEnCharge || prestations.find(p => p.datePriseEnCharge)?.datePriseEnCharge || '',
            heurePriseEnCharge: first.heurePriseEnCharge || prestations.find(p => p.heurePriseEnCharge)?.heurePriseEnCharge || '',
            telephone: first.patientTelephone || '',
            adresse: first.patientAdresse || '',
            numeroRegistre: first.numeroRegistre || '',
            lettreNumero: first.lettreGarantieNumero || '',
            service: first.service || '',
            ircIra: first.ircIra || '',
            indicationCbt: first.indicationCbt || '',
            verificationCarte: first.verificationCarte || '',
            statutDossier: 'A_COMPLETER',
            montantTotal: mntTotal,
            montantSencsu: mntSencsu,
            montantBeneficiaire: mntBeneficiaire,
            statutLigne: 'CONFORME',
            prestations,
            pieces: [],
            documents: []
          };
        });
        return patients.reverse().sort((a, b) =>
          (b.datePriseEnCharge || '').localeCompare(a.datePriseEnCharge || '')
        );
      }
    }

    // 2. Extraire les patients réels si factureOrigine est une Facture d'officine
    if (fac.factureOrigine && fac.typeEtablissement === 'PHARMACIE') {
      const fp = fac.factureOrigine as Facture;
      if (fp.lignes && fp.lignes.length > 0) {
        const groups: Record<string, LigneFacture[]> = {};
        fp.lignes.forEach((l, idx) => {
          const key = l.patientMatricule || l.patientNomPrenom || `p-${idx}`;
          if (!groups[key]) groups[key] = [];
          groups[key].push(l);
        });

        return Object.entries(groups).map(([key, lines]) => {
          const first = lines[0];
          const nomPrenom = (first.patientNomPrenom || '').split(' ');
          const prestations = lines.map((l, lIdx) => {
            const montant = l.montant || ((l.quantite || 1) * (l.prixUnitaire || 0));
            const montantSencsu = Math.round(montant * 0.5);
            const montantBeneficiaire = Math.max(0, montant - montantSencsu);
            return {
              id: `${key}-l${lIdx}`,
              ligneIndex: fp.lignes?.indexOf(l) ?? -1,
              dossierId: key,
              designation: l.medicament || '',
              codeActe: l.codeProduit || `MED-${lIdx + 1}`,
              datePriseEnCharge: '',
              quantite: l.quantite || 1,
              prixUnitaire: l.prixUnitaire || 0,
              montant,
              montantSencsu,
              montantBeneficiaire,
              statutLigne: String(l.statutLigne || 'EN_ATTENTE'),
              motifRejet: l.motifRejet
            };
          });

          const mntTotal = prestations.reduce((sum, p) => sum + p.montant, 0);
          const mntSencsu = prestations.reduce((sum, p) => sum + p.montantSencsu, 0);
          const mntBeneficiaire = prestations.reduce((sum, p) => sum + p.montantBeneficiaire, 0);

          const pieces = [
            ...(lines.some(l => !!l.ticketCaisse) ? ['TICKET_CAISSE'] : []),
            ...(lines.some(l => !!l.bonCommande) ? ['BON_COMMANDE'] : []),
            ...(lines.some(l => !!l.ordonnance) ? ['ORDONNANCE'] : [])
          ];
          const documents = [
            { type: 'TICKET_CAISSE', image: lines.find(l => l.ticketCaisse)?.ticketCaisse },
            { type: 'BON_COMMANDE', image: lines.find(l => l.bonCommande)?.bonCommande },
            { type: 'ORDONNANCE', image: lines.find(l => l.ordonnance)?.ordonnance }
          ].filter(document => !!document.image);

          return {
            id: key,
            nom: nomPrenom[0] || '',
            prenom: nomPrenom.slice(1).join(' ') || '',
            matricule: first.patientMatricule || '',
            cni: '',
            sexe: '',
            dateNaissance: '',
            datePriseEnCharge: '',
            statutDossier: pieces.length ? 'COMPLET' : 'A_COMPLETER',
            montantTotal: mntTotal,
            montantSencsu: mntSencsu,
            montantBeneficiaire: mntBeneficiaire,
            statutLigne: 'CONFORME',
            prestations,
            pieces,
            documents
          };
        }).reverse();
      }
    }

    return [];
  }

  /**
   * Modifie en temps réel une prestation au sein d'une facture
   */
  modifierPrestation(
    factureId: string,
    patientId: string,
    prestationId: string,
    modifs: { designation: string; codeActe: string; quantite: number; prixUnitaire: number }
  ): void {
    const state = this.getFacturesState();
    const patients = state[factureId]?.customPatients;
    if (!patients) return;

    for (const pat of patients) {
      if (pat.id === patientId || pat.prestations.some((pr: any) => pr.id === prestationId)) {
        for (const pr of pat.prestations) {
          if (pr.id === prestationId) {
            pr.designation = modifs.designation;
            pr.codeActe = modifs.codeActe;
            pr.quantite = Number(modifs.quantite);
            pr.prixUnitaire = Number(modifs.prixUnitaire);
            pr.montant = pr.quantite * pr.prixUnitaire;
            pr.montantSencsu = Math.round(pr.montant * 0.8);
            pr.montantBeneficiaire = Math.round(pr.montant * 0.2);
          }
        }
        pat.montantTotal = pat.prestations.reduce((sum: number, p: any) => sum + p.montant, 0);
      }
    }

    const totalFacture = patients.reduce((sum: number, p: any) => sum + p.montantTotal, 0);
    const totalSencsu = Math.round(totalFacture * 0.8);

    state[factureId] = {
      ...(state[factureId] || {}),
      customPatients: patients,
      montantTotal: totalFacture,
      montantSencsu: totalSencsu
    };
    this.setFacturesState(state);
    this.factureEvents.notifyChanged();
  }

  /**
   * Supprime en temps réel une prestation d'une facture
   */
  supprimerPrestation(factureId: string, patientId: string, prestationId: string): void {
    const state = this.getFacturesState();
    const patients = state[factureId]?.customPatients;
    if (!patients) return;

    for (const pat of patients) {
      if (pat.id === patientId || pat.prestations.some((pr: any) => pr.id === prestationId)) {
        pat.prestations = pat.prestations.filter((pr: any) => pr.id !== prestationId);
        pat.montantTotal = pat.prestations.reduce((sum: number, p: any) => sum + p.montant, 0);
      }
    }

    const patientsActifs = patients.filter((pat: any) => pat.prestations.length > 0);
    const totalFacture = patients.reduce((sum: number, p: any) => sum + p.montantTotal, 0);
    const totalSencsu = Math.round(totalFacture * 0.8);

    state[factureId] = {
      ...(state[factureId] || {}),
      customPatients: patients,
      montantTotal: totalFacture,
      montantSencsu: totalSencsu,
      nombreBeneficiaires: patientsActifs.length
    };
    this.setFacturesState(state);
    this.factureEvents.notifyChanged();
  }

  /**
   * Supprime définitivement une facture
   */
  /** Contexte de navigation conservé pour le retour depuis la page détail patient. */
  suiviNavContext: SuiviNavContext | null = null;

  /**
   * Charge le détail d'un patient par son ID (depuis le contexte courant ou par recherche dans les factures).
   */
  getDetailPatientSuivi(patientId: string): Observable<PatientDetailSuiviResult> {
    const ctx = this.suiviNavContext;
    if (ctx?.factureSelectionnee) {
      const patients = ctx.patientsDeLaFacture?.length
        ? ctx.patientsDeLaFacture
        : this.getPatientsPourFacture(ctx.factureSelectionnee);
      const found = patients.find((p: any) => p.id === patientId);
      if (found) {
        return of({
          patient: found,
          facture: ctx.factureSelectionnee,
          districtNom: ctx.districtSelectionne?.nom || ctx.factureSelectionnee.districtNom || '',
          posteNom: ctx.posteSelectionne?.nom || ctx.prestataireSelectionne?.nom || ctx.factureSelectionnee.etablissementNom || ''
        });
      }
    }
    return forkJoin({
      factures: this.getToutesFacturesResumes(true, true).pipe(catchError(() => of([]))),
      districts: this.districtService.getDistricts().pipe(catchError(() => of([]))),
      structures: this.structureService.getStructures().pipe(catchError(() => of([])))
    }).pipe(map(({ factures, districts, structures }) => {
      for (const fac of factures) {
        const patients = this.getPatientsPourFacture(fac);
        const found = patients.find((p: any) => p.id === patientId);
        if (found) {
          const structure = structures.find(s => s.id === fac.etablissementId);
          const districtId = fac.districtId || structure?.districtId;
          const district = districts.find(d => d.id === districtId);
          return {
            patient: found,
            facture: fac,
            districtNom: district?.nom || fac.districtNom || '',
            posteNom: structure?.nom || fac.etablissementNom || ''
          };
        }
      }
      return { patient: null, facture: null, districtNom: '', posteNom: '' };
    }));
  }

  /**
   * Modifie les métadonnées d'une facture depuis l'espace régional
   */
  modifierFacture(factureId: string, patch: { numero?: string; mois?: number; annee?: number; regime?: string; statut?: string }): void {
    const state = this.getFacturesState();
    state[factureId] = {
      ...(state[factureId] || {}),
      ...patch
    };
    this.setFacturesState(state);
    this.structureService.modifierMetadonneesRegion(factureId, patch).pipe(
      catchError(() => of(null))
    ).subscribe(() => {
      this.api.invalidateCache();
      this.factureEvents.notifyChanged();
    });
  }

  /**
   * Retire un patient d'une facture et recalcule les totaux
   */
  retirerPatient(facture: FactureAssigneeResume, patient: { id: string; lettreNumero?: string; matricule?: string; nom?: string; prenom?: string }): void {
    const state = this.getFacturesState();
    const basePatients = state[facture.id]?.customPatients || this.getPatientsPourFacture(facture);
    const restants = basePatients.filter((p: any) => p.id !== patient.id);
    const totalFacture = restants.reduce((sum: number, p: any) => sum + (p.montantTotal || 0), 0);
    const totalSencsu = restants.reduce((sum: number, p: any) => {
      if (typeof p.montantSencsu === 'number') return sum + p.montantSencsu;
      const tauxPatient = facture.typeEtablissement === 'PHARMACIE'
        ? 0.5
        : tauxSencsuPoste(facture.regime as Regime, p.categorieCarte);
      return sum + Math.round((p.montantTotal || 0) * tauxPatient);
    }, 0);
    const nbBen = restants.filter((p: any) => (p.prestations || []).length > 0).length || restants.length;

    state[facture.id] = {
      ...(state[facture.id] || {}),
      customPatients: restants,
      montantTotal: totalFacture,
      montantSencsu: totalSencsu,
      nombreBeneficiaires: nbBen
    };
    this.setFacturesState(state);

    if (facture.typeEtablissement === 'STRUCTURE' && (patient.id || patient.lettreNumero || patient.matricule || patient.nom)) {
      this.structureService.supprimerPatient(facture.id, {
        dossierId: patient.id,
        lettreNumero: patient.lettreNumero,
        matricule: patient.matricule,
        nom: patient.nom,
        prenom: patient.prenom
      }).pipe(
        catchError(() => of(null))
      ).subscribe(updatedFs => {
        if (updatedFs) {
          facture.factureOrigine = updatedFs;
        }
        this.api.invalidateCache();
        this.factureEvents.notifyChanged();
      });
    } else {
      this.factureEvents.notifyChanged();
    }
  }

  supprimerFacture(factureId: string): void {
    const state = this.getFacturesState();
    state[factureId] = {
      ...(state[factureId] || {}),
      supprimee: true
    };
    this.setFacturesState(state);

    forkJoin([
      this.structureService.deleteFacture(factureId).pipe(catchError(() => of(null))),
      this.factureService.delete(factureId).pipe(catchError(() => of(null)))
    ]).subscribe(() => {
      this.api.invalidateCache();
      this.factureEvents.notifyChanged();
    });
  }
}
