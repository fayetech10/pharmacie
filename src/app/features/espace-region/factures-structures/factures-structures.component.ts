import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { anneesDisponibles } from '../../../core/utils/annees';
import { ConfirmService } from '../../../core/services/confirm.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin, of, Observable } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatMenuModule } from '@angular/material/menu';
import { ActivatedRoute, Router } from '@angular/router';
import { SrGestionService, FactureAssigneeResume, PostePolariseRow } from '../services/sr-gestion.service';
import { DossiersGlobauxService } from '../services/dossiers-globaux.service';
import { FactureStructure, DossierPatient, DocumentComplementaire, LigneFactureStructure, StructureSanitaire, TypePiece, typeEffectifStructure } from '../../../core/models/structure.model';
import { REGIME_LABELS, Regime } from '../../../core/models/bcsu.model';
import { StructureService } from '../../../core/services/structure.service';
import { DistrictService } from '../../../core/services/district.service';
import { AuthService } from '../../../core/services/auth.service';
import { District } from '../../../core/models/referentiel.model';
import { apparenceStatut } from '../../../core/models/statuts';
import { FactureCountService } from '../../../core/services/facture-count.service';
import { telecharger } from '../../espace-poste/poste-facturation';
import { DossierPatientContenuComponent } from '../../espace-poste/dossier-patient-dialog/dossier-patient-contenu.component';
import { telechargerFichier } from '../../../core/utils/telechargement';

export interface StructureEntonnoir {
  id: string;
  code: string;
  nom: string;
  type: 'EPS' | 'DISTRICT';
  ville?: string;
  nombrePostesCentres?: number;
  montantTotal: number;
  nombreFactures: number;
  nombreBeneficiaires: number;
  statutsFactures: string[];
}

export interface RegimeEntonnoir {
  code: string;
  libelle: string;
  couleur: string;
  montantTotal: number;
  nombreMoisFactures: number;
  nombreBeneficiaires: number;
}

export interface MoisEntonnoir {
  mois: number;
  nomMois: string;
  facturee: boolean; // Si facturée -> affichée en VERT
  factureId?: string;
  numeroFacture?: string;
  montantTotal?: number;
  montantSencsu?: number;
  nombreBeneficiaires?: number;
  statut?: string; // A_TRAITER, EN_COURS_SR, VALIDEE_SR, REJETEE_SR, ENVOYEE_NC
  controleurNom?: string;
  commentaireRejet?: string;
}

export interface PatientLigneDetail {
  id: string;
  nom: string;
  prenom: string;
  matricule: string;
  cni: string;
  sexe: string;
  dateNaissance: string;
  datePriseEnCharge?: string;
  heurePriseEnCharge?: string;
  telephone?: string;
  adresse?: string;
  numeroRegistre?: string;
  lettreNumero?: string;
  service?: string;
  ircIra?: string;
  indicationCbt?: string;
  verificationCarte?: string;
  categorieCarte?: string;
  etatCarte?: string;
  dateDebutValiditeCarte?: string;
  dateFinValiditeCarte?: string;
  mutuelle?: string;
  typeAdhesion?: string;
  tauxCouverture?: number;
  statutDossier: string;
  montantTotal: number;
  statutLigne: string; // CONFORME, REJETEE
  motifRejet?: string;
  prestations: LigneFactureStructure[];
  pieces: string[];
}

/** Filtre de statut de l'entonnoir (en tête de l'écran, repris aux niveaux postes et mois). */
export type FiltreStatutEntonnoir = 'ENVOYEE' | 'EN_COURS' | 'A_TRANSMETTRE' | 'VALIDEE' | 'REJETEE' | 'TOUS';

export const FILTRES_STATUT_ENTONNOIR: { valeur: FiltreStatutEntonnoir; libelle: string }[] = [
  { valeur: 'ENVOYEE', libelle: 'Reçues, à traiter' },
  { valeur: 'EN_COURS', libelle: 'En cours de contrôle' },
  { valeur: 'A_TRANSMETTRE', libelle: 'À transmettre au NC' },
  { valeur: 'VALIDEE', libelle: 'Validées / payées' },
  { valeur: 'REJETEE', libelle: 'Rejetées' },
  { valeur: 'TOUS', libelle: 'Tous les statuts' }
];

/** Valeurs acceptées dans `?statut=` (liens du tableau de bord SR compris). */
const STATUT_DEMANDE: Record<string, FiltreStatutEntonnoir> = {
  A_TRAITER: 'ENVOYEE', ENVOYEE: 'ENVOYEE', EN_COURS: 'EN_COURS', EN_COURS_SR: 'EN_COURS',
  VALIDEE_SR: 'A_TRANSMETTRE', A_TRANSMETTRE: 'A_TRANSMETTRE', VALIDEE: 'VALIDEE',
  REJETEE: 'REJETEE', TOUS: 'TOUS'
};

interface InfoPatient {
  libelle: string;
  valeur: string;
  mono?: boolean;
}

@Component({
  selector: 'app-factures-structures',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatTooltipModule, MatSnackBarModule, MatMenuModule, DossierPatientContenuComponent],
  templateUrl: './factures-structures.component.html'
})
export class FacturesStructuresComponent implements OnInit {
  private confirmService = inject(ConfirmService);
  private destroyRef = inject(DestroyRef);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  /** Statut retenu en tête de l'entonnoir ; par défaut, ce qui attend le SR (comportement historique). */
  filtreStatutGlobal: FiltreStatutEntonnoir = 'ENVOYEE';
  readonly filtresStatut = FILTRES_STATUT_ENTONNOIR;
  // Niveau dans l'entonnoir :
  // 1 = Liste des 4 hôpitaux et 9 districts
  // 15 = Postes de santé polarisés du district sanitaire sélectionné
  // 2 = Régimes de la structure ou du poste choisi
  // 3 = Mois du régime choisi (mois facturés en vert)
  // 4 = Facture d'un mois sélectionné (Bénéficiaires style poste de santé)
  // 5 = Page Prestations du patient sélectionné (Dossier dessus, Prestations en dessous)
  niveauEntonnoir: 1 | 15 | 2 | 3 | 4 | 5 = 1;

  structures: StructureEntonnoir[] = [];
  facturesCourantes: FactureAssigneeResume[] = [];
  structureSelectionnee: StructureEntonnoir | null = null;

  // Postes polarisés du district sanitaire
  postesDuDistrict: PostePolariseRow[] = [];
  facturesDuDistrict: FactureAssigneeResume[] = [];
  facturesDuPosteSelectionne: FactureAssigneeResume[] = [];
  postesFiltres: PostePolariseRow[] = [];
  totalMontantPostes = 0;
  totalSencsuPostes = 0;
  totalFacturesPostes = 0;
  posteSelectionne: PostePolariseRow | null = null;
  searchPoste = '';
  filtreStatutFacture = '';

  regimes: RegimeEntonnoir[] = [];
  chargementRegimes = false;
  regimeSelectionne: RegimeEntonnoir | null = null;

  annee = new Date().getFullYear();
  anneesDispo = anneesDisponibles(2024);
  moisFiltre: number | null = null;
  filtreStatutMois = ''; // filtre tous les statuts

  moisListe: MoisEntonnoir[] = [];
  moisSelectionne: MoisEntonnoir | null = null;

  // Facture active (niveau 4)
  factureActive: FactureStructure | null = null;
  factureActiveResume: FactureAssigneeResume | null = null;
  exportPdfEnCours = false;
  patients: PatientLigneDetail[] = [];
  patientSelectionne: PatientLigneDetail | null = null;
  patientSelectionnePourDossier: PatientLigneDetail | null = null;
  afficherModalDossier = false;
  chargementDossier = false;
  factureDossier: FactureStructure | null = null;
  dossierActif: DossierPatient | null = null;
  documentsDossier: DocumentComplementaire[] = [];
  feuilleSoinsDossier?: { id: string; numero: string };
  afficherIdentitePatient = false;

  // Recherche patient
  searchPatient = '';

  // Modal Modifier Prestation
  afficherModalModifPrestation = false;
  prestationAModifier: any = null;
  patientDePrestation: PatientLigneDetail | null = null;
  formModifPrestation = {
    designation: '',
    codeActe: '',
    quantite: 1,
    prixUnitaire: 0
  };

  // Modal Supprimer Prestation
  afficherModalSupprPrestation = false;
  prestationASupprimer: any = null;
  patientDePrestationASupprimer: PatientLigneDetail | null = null;

  // Modal Supprimer Facture
  afficherModalSupprFacture = false;
  factureASupprimer: FactureAssigneeResume | null = null;

  // Modal de rejet
  afficherModalRejet = false;
  /** Évite les doubles validations pendant l'appel serveur. */
  validationEnCours = false;
  typeRejetActuel: 'FACTURE' | 'PATIENT' | 'PRESTATION' = 'FACTURE';
  cibleRejetId = '';
  cibleRejetNom = '';
  motifRejetInput = '';

  loading = false;
  private requeteChargementDonnees = 0;
  telechargementEnCours = false;

  readonly MOIS_NOMS = [
    '', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
    'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
  ];

  constructor(
    private srService: SrGestionService,
    private dossiersGlobaux: DossiersGlobauxService,
    private structureService: StructureService,
    private districtService: DistrictService,
    public auth: AuthService,
    private snackBar: MatSnackBar,
    public factureCount: FactureCountService
  ) {}

  ngOnInit(): void {
    // `?statut=` (lien du tableau de bord) : fixe le filtre puis charge. Suivi en continu, pour un
    // nouveau lien vers le même écran.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const demande = STATUT_DEMANDE[(params.get('statut') || '').toUpperCase()];
      const filtre = demande || 'ENVOYEE';
      const premierChargement = !this.structures.length && !this.loading;
      if (filtre === this.filtreStatutGlobal && !premierChargement) return;
      this.filtreStatutGlobal = filtre;
      if (this.niveauEntonnoir !== 1) this.allerAuNiveau(1);
      this.initialiserStructures();
    });
    this.factureCount.newStructureIdsChanged$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.rafraichirFacturesCourantes());
  }

  // ===================== NIVEAU 1 : LES 4 HÔPITAUX ET 9 DISTRICTS =====================

  initialiserStructures(): void {
    const requete = ++this.requeteChargementDonnees;
    this.loading = true;
    const regionId = this.auth.getCurrentUser()?.regionId;
    forkJoin({
      factures: this.srService.getToutesFacturesResumes().pipe(catchError(() => of([]))),
      structures: this.structureService.getStructures().pipe(catchError(() => of([] as StructureSanitaire[]))),
      districts: this.districtService.getDistricts(regionId || undefined).pipe(catchError(() => of([] as District[])))
    }).pipe(
      map(({ factures, structures, districts }) => {
        const facturesAnnee = factures.filter(f => this.factureDansPeriode(f));
        const facturesEnvoyeesATraiter = facturesAnnee.filter(f =>
          this.statutCorrespondAuFiltre(f.statut, this.filtreStatutGlobal)
        );
        this.facturesCourantes = facturesAnnee.filter(f => f.typeEtablissement === 'STRUCTURE');
        const structuresParDistrict = new Map<string, StructureSanitaire[]>();
        for (const structure of structures) {
          if (!structure.districtId) continue;
          const groupe = structuresParDistrict.get(structure.districtId) || [];
          groupe.push(structure);
          structuresParDistrict.set(structure.districtId, groupe);
        }

        const eps: StructureEntonnoir[] = structures
          .filter(s => typeEffectifStructure(s) === 'EPS')
          .map(s => {
            const facturesEps = facturesEnvoyeesATraiter.filter(f => f.etablissementId === s.id);
            return {
              id: s.id,
              code: s.code,
              nom: s.nom,
              type: 'EPS' as const,
              montantTotal: facturesEps.reduce((sum, f) => sum + f.montantTotal, 0),
              nombreFactures: facturesEps.length,
              nombreBeneficiaires: facturesEps.reduce((sum, f) => sum + f.nombreBeneficiaires, 0),
              statutsFactures: Array.from(new Set(facturesEps.map(f => f.statut)))
            };
          });

        const districtsRegion = regionId
          ? districts.filter(d => !d.regionId || d.regionId === regionId)
          : districts;
        const districtsListe: StructureEntonnoir[] = districtsRegion.map(d => {
          const structuresDistrict = structuresParDistrict.get(d.id) || [];
          const idsStructures = new Set(structuresDistrict.map(s => s.id));
          const facturesDistrict = facturesEnvoyeesATraiter.filter(f =>
            f.districtId === d.id || idsStructures.has(f.etablissementId)
          );
          return {
            id: d.id,
            code: d.code,
            nom: d.nom,
            type: 'DISTRICT' as const,
            nombrePostesCentres: structuresDistrict.filter(s => {
              const type = typeEffectifStructure(s);
              return type === 'PS' || type === 'CS';
            }).length,
            montantTotal: facturesDistrict.reduce((sum, f) => sum + f.montantTotal, 0),
            nombreFactures: facturesDistrict.length,
            nombreBeneficiaires: facturesDistrict.reduce((sum, f) => sum + f.nombreBeneficiaires, 0),
            statutsFactures: Array.from(new Set(facturesDistrict.map(f => f.statut)))
          };
        });

        // N'afficher que les structures qui ont au moins une facture au statut retenu.
        const comparerDistricts = (a: StructureEntonnoir, b: StructureEntonnoir) =>
          b.nombreFactures - a.nombreFactures || a.nom.localeCompare(b.nom, 'fr');
        const districtsAvecFactures = districtsListe
          .filter(d => d.nombreFactures > 0)
          .sort(comparerDistricts);
        const epsAvecFactures = eps.filter(s => s.nombreFactures > 0).sort(comparerDistricts);
        // Conserver les vrais identifiants backend (UUID) pour le chargement des détails.
        return [...districtsAvecFactures, ...epsAvecFactures];
      })
    ).subscribe({
      next: list => {
        if (requete !== this.requeteChargementDonnees) return;
        this.structures = list;
        this.loading = false;
      },
      error: () => {
        if (requete !== this.requeteChargementDonnees) return;
        this.structures = [];
        this.loading = false;
        this.snackBar.open('Impossible de charger les structures et leurs factures.', 'Fermer', { duration: 5000 });
      }
    });
  }

  private rafraichirFacturesCourantes(): void {
    // Compteur de nouveautés : un échec garde simplement les valeurs précédentes.
    this.srService.getToutesFacturesResumes().pipe(catchError(() => of(null))).subscribe(factures => {
      if (!factures) return;
      this.facturesCourantes = factures.filter(f =>
        f.typeEtablissement === 'STRUCTURE' &&
        this.factureDansPeriode(f)
      );
    });
  }

  nouvellesFacturesStructure(structure: StructureEntonnoir): number {
    return this.facturesCourantes.filter(f =>
      f.typeEtablissement === 'STRUCTURE' &&
      (structure.type === 'EPS'
        ? f.etablissementId === structure.id
        : f.districtId === structure.id || f.districtNom === structure.nom) &&
      this.factureCount.isNewStructureInvoice(f.id)
    ).length;
  }

  nouvellesFacturesPoste(poste: PostePolariseRow): number {
    return this.facturesCourantes.filter(f =>
      f.typeEtablissement === 'STRUCTURE' &&
      this.factureAppartientA(f, poste.id) &&
      this.factureCount.isNewStructureInvoice(f.id)
    ).length;
  }

  /** Même clé de structure pour les factures récentes et les anciennes factures importées. */
  private factureAppartientA(facture: FactureAssigneeResume, structureId: string): boolean {
    const origine = facture.factureOrigine as FactureStructure | undefined;
    return facture.posteId === structureId
      || facture.etablissementId === structureId
      || origine?.structureSanitaireId === structureId;
  }

  estDistrict(s: any): boolean {
    if (!s) return false;
    return s.type === 'DISTRICT' || (s.nom && (s.nom || '').toLowerCase().includes('district'));
  }

  changerMoisFiltre(): void {
    if (this.niveauEntonnoir === 1) {
      this.initialiserStructures();
    } else if (this.niveauEntonnoir === 15 && this.structureSelectionnee) {
      this.chargerPostesDuDistrict(this.structureSelectionnee.id);
    }
  }

  private factureDansPeriode(facture: Pick<FactureAssigneeResume, 'annee' | 'mois'>): boolean {
    return facture.annee === this.annee && (!this.moisFiltre || facture.mois === this.moisFiltre);
  }

  selectionnerStructure(s: StructureEntonnoir): void {
    this.structureSelectionnee = s;
    this.posteSelectionne = null;
    this.regimeSelectionne = null;
    this.moisSelectionne = null;
    this.patientSelectionne = null;

    if (this.estDistrict(s)) {
      // Si district sanitaire -> Niveau 15 (Postes de santé polarisés)
      this.niveauEntonnoir = 15;
      this.searchPoste = '';
      this.filtreStatutFacture = this.filtreSousNiveau;
      this.chargerPostesDuDistrict(s.id);
    } else {
      // Si hôpital (EPS) -> Niveau 2 (Régimes)
      this.niveauEntonnoir = 2;
      this.chargerRegimesDeLaStructure(s);
    }
  }

  // ===================== NIVEAU 1.5 : POSTES POLARISÉS DU DISTRICT =====================

  chargerPostesDuDistrict(districtId: string): void {
    const requete = ++this.requeteChargementDonnees;
    this.loading = true;
    this.postesDuDistrict = [];
    this.facturesDuDistrict = [];
    this.recalculerPostesFiltres();
    forkJoin({
      postes: this.srService.getPostesPolarises(districtId, this.annee, this.moisFiltre || undefined),
      factures: this.srService.getToutesFacturesResumes(false, false, true)
    }).subscribe(({ postes, factures }) => {
      if (requete !== this.requeteChargementDonnees) return;
      const idsPostes = new Set(postes.map(poste => poste.id));
      this.facturesDuDistrict = factures.filter(f =>
        f.typeEtablissement === 'STRUCTURE' &&
        this.factureDansPeriode(f) &&
        (f.districtId === districtId || Array.from(idsPostes).some(id => this.factureAppartientA(f, id)))
      );
      this.postesDuDistrict = postes;
      this.recalculerPostesFiltres();
      this.loading = false;
    }, () => {
      if (requete !== this.requeteChargementDonnees) return;
      this.postesDuDistrict = [];
      this.facturesDuDistrict = [];
      this.recalculerPostesFiltres();
      this.loading = false;
      this.snackBar.open('Impossible de charger les factures envoyées de ce district.', 'Fermer', { duration: 5000 });
    });
  }

  selectionnerPoste(p: PostePolariseRow): void {
    this.posteSelectionne = p;
    this.regimeSelectionne = null;
    this.moisSelectionne = null;
    this.patientSelectionne = null;
    this.moisListe = [];
    this.regimes = [];
    this.facturesDuPosteSelectionne = [];
    this.niveauEntonnoir = 2;
    this.chargerRegimesDuPoste(p);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  recalculerPostesFiltres(): void {
    const q = this.searchPoste.toLowerCase().trim();
    const postesSelonStatut = this.postesDuDistrict.map(poste => {
      const facturesPoste = this.facturesDuDistrict.filter(f =>
        this.factureAppartientA(f, poste.id) &&
        (!this.filtreStatutFacture || this.statutCorrespondAuFiltre(f.statut, this.filtreStatutFacture))
      );
      return {
        ...poste,
        factureEnvoyeePeriode: facturesPoste.some(f => this.statutCorrespondAuFiltre(f.statut, 'ENVOYEE')),
        statutSuiviPeriode: facturesPoste.length ? 'ENVOYEE' as const : 'A_SAISIR' as const,
        nombreFactures: facturesPoste.length,
        montantTotal: facturesPoste.reduce((total, f) => total + f.montantTotal, 0),
        montantSencsu: facturesPoste.reduce((total, f) => total + f.montantSencsu, 0),
        nombreBeneficiaires: facturesPoste.reduce((total, f) => total + f.nombreBeneficiaires, 0),
        statutsFactures: Array.from(new Set(facturesPoste.map(f => f.statut)))
      };
    }).filter(poste => poste.nombreFactures > 0);

    this.totalMontantPostes = postesSelonStatut.reduce((sum, p) => sum + p.montantTotal, 0);
    this.totalSencsuPostes = postesSelonStatut.reduce((sum, p) => sum + p.montantSencsu, 0);
    this.totalFacturesPostes = postesSelonStatut.reduce((sum, p) => sum + p.nombreFactures, 0);
    this.postesFiltres = postesSelonStatut.filter(p =>
      !q || (p.nom || '').toLowerCase().includes(q) || (p.code || '').toLowerCase().includes(q)
    );
  }

  trackById(_index: number, item: { id?: string; code?: string; mois?: number }): string | number {
    return item.id ?? item.code ?? item.mois ?? _index;
  }

  /** Change le statut en tête : retour à la liste des structures, adresse tenue à jour. */
  changerFiltreStatutGlobal(filtre: FiltreStatutEntonnoir): void {
    this.filtreStatutGlobal = filtre;
    this.allerAuNiveau(1);
    this.initialiserStructures();
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { statut: filtre === 'ENVOYEE' ? null : filtre },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  get libelleFiltreStatutGlobal(): string {
    return this.filtresStatut.find(f => f.valeur === this.filtreStatutGlobal)?.libelle || '';
  }

  /**
   * Filtre repris aux niveaux postes et mois. Par défaut (« à traiter »), ces niveaux montrent
   * toutes les factures, comme avant ; un statut choisi explicitement les suit jusqu'aux mois.
   */
  private get filtreSousNiveau(): string {
    return this.filtreStatutGlobal === 'ENVOYEE' || this.filtreStatutGlobal === 'TOUS' ? '' : this.filtreStatutGlobal;
  }

  private statutCorrespondAuFiltre(statut: string, filtre: string): boolean {
    // ENVOYEE_NC = transmise au niveau central par le SR : déjà validée par lui, plus « à traiter ».
    const statutsEnvoyes = ['SOUMISE_CS', 'ENVOYEE', 'A_TRAITER'];
    const statutsRejetes = ['REJETEE_CS', 'REJETEE_SR', 'REJETEE_NC'];
    const statutsValides = ['VALIDEE_SR', 'ENVOYEE_NC', 'VALIDEE_NC', 'PAYEE'];
    const statutsEnCours = ['EN_COURS_SR'];
    const statutsConnus = [...statutsEnvoyes, ...statutsRejetes, ...statutsValides, ...statutsEnCours];

    switch (filtre) {
      case 'ENVOYEE': return statutsEnvoyes.includes(statut);
      case 'REJETEE': return statutsRejetes.includes(statut);
      case 'VALIDEE': return statutsValides.includes(statut);
      case 'EN_COURS': return statutsEnCours.includes(statut);
      case 'A_TRANSMETTRE': return statut === 'VALIDEE_SR';
      case 'AUTRE': return !statutsConnus.includes(statut);
      default: return true;
    }
  }

  libelleStatut(statut?: string): string {
    return apparenceStatut(statut).libelle;
  }

  classeStatut(statut?: string): string {
    return apparenceStatut(statut).classe;
  }

  // ===================== NIVEAU 2 : RÉGIMES DE LA STRUCTURE OU DU POSTE =====================

  chargerRegimesDeLaStructure(s: StructureEntonnoir): void {
    const fSiennes = this.facturesCourantes.filter(f =>
      this.factureAppartientA(f, s.id) && this.factureDansPeriode(f));
    this.regimes = this.regimesPourFactures(fSiennes);
  }

  chargerRegimesDuPoste(p: PostePolariseRow): void {
    // Si les factures du district contiennent déjà les factures de ce poste, afficher immédiatement.
    const facturesLocales = this.facturesDuDistrict.filter(f =>
      f.typeEtablissement === 'STRUCTURE'
      && this.factureAppartientA(f, p.id)
      && this.factureDansPeriode(f));
    if (facturesLocales.length > 0) {
      this.facturesDuPosteSelectionne = facturesLocales;
      this.regimes = this.regimesPourFactures(facturesLocales);
      this.chargementRegimes = false;
    } else {
      this.chargementRegimes = true;
    }

    this.srService.getToutesFacturesResumes(false, false, true).subscribe({
      next: factures => {
        if (this.posteSelectionne?.id !== p.id) return;
        // Ne PAS filtrer par statut 'ENVOYEE' uniquement : les factures validées,
        // rejetées ou en cours doivent aussi apparaître (cohérent avec les hôpitaux).
        const facturesDuPoste = factures.filter(f =>
          f.typeEtablissement === 'STRUCTURE'
          && this.factureAppartientA(f, p.id)
          && this.factureDansPeriode(f));
        if (facturesDuPoste.length > 0 || facturesLocales.length === 0) {
          this.facturesDuPosteSelectionne = facturesDuPoste;
          this.regimes = this.regimesPourFactures(facturesDuPoste);
        }
        this.chargementRegimes = false;
      },
      error: () => {
        if (this.posteSelectionne?.id !== p.id) return;
        if (!this.facturesDuPosteSelectionne.length) {
          this.regimes = [];
          this.snackBar.open('Impossible de charger les factures de ce poste.', 'Fermer', { duration: 5000 });
        }
        this.chargementRegimes = false;
      }
    });
  }

  private codeRegimeEffectif(regime?: string): string {
    return regime && regime.trim() ? regime.trim() : 'NON_PRECISE';
  }

  private libelleRegimePourListe(code: string): string {
    if (code === 'NON_PRECISE') return 'Régime non précisé';
    const connu = REGIME_LABELS[code as Regime];
    if (connu) return connu;
    return code.replace(/_/g, ' ').toLocaleLowerCase('fr-FR').replace(/^./, lettre => lettre.toLocaleUpperCase('fr-FR'));
  }

  private regimesPourFactures(factures: FactureAssigneeResume[]): RegimeEntonnoir[] {
    const regimesConnus = this.srService.REGIMES_LIST.map(regime => {
      const facturesDuRegime = factures.filter(f => this.codeRegimeEffectif(f.regime) === regime.code);
      return {
        code: regime.code,
        libelle: regime.libelle,
        couleur: regime.couleur,
        montantTotal: facturesDuRegime.reduce((total, facture) => total + facture.montantTotal, 0),
        nombreMoisFactures: new Set(facturesDuRegime.map(facture => facture.mois)).size,
        nombreBeneficiaires: facturesDuRegime.reduce((total, facture) => total + facture.nombreBeneficiaires, 0)
      };
    });
    const codesConnus = new Set(regimesConnus.map(regime => regime.code));
    const regimesInconnus = Array.from(new Set(factures.map(f => this.codeRegimeEffectif(f.regime)).filter(code => !codesConnus.has(code))))
      .map(code => {
        const facturesDuRegime = factures.filter(f => this.codeRegimeEffectif(f.regime) === code);
        return {
          code,
          libelle: this.libelleRegimePourListe(code),
          couleur: 'slate',
          montantTotal: facturesDuRegime.reduce((total, facture) => total + facture.montantTotal, 0),
          nombreMoisFactures: new Set(facturesDuRegime.map(facture => facture.mois)).size,
          nombreBeneficiaires: facturesDuRegime.reduce((total, facture) => total + facture.nombreBeneficiaires, 0)
        };
      });
    return [...regimesConnus, ...regimesInconnus].filter(regime => regime.nombreMoisFactures > 0);
  }

  selectionnerRegime(r: RegimeEntonnoir): void {
    this.regimeSelectionne = r;
    this.moisSelectionne = null;
    this.patientSelectionne = null;
    this.filtreStatutMois = this.filtreSousNiveau;
    this.niveauEntonnoir = 3;
    this.chargerMoisDuRegime();
  }

  // ===================== NIVEAU 3 : LES MOIS (MOIS FACTURÉS EN VERT) =====================

  chargerMoisDuRegime(): void {
    if ((!this.structureSelectionnee && !this.posteSelectionne) || !this.regimeSelectionne) return;

    const cibleId = this.posteSelectionne ? this.posteSelectionne.id : this.structureSelectionnee!.id;

    const source = this.posteSelectionne
      ? this.facturesDuPosteSelectionne
      : this.facturesCourantes;
    const fDuMois = source.filter(f =>
      this.factureAppartientA(f, cibleId) &&
      this.codeRegimeEffectif(f.regime) === this.regimeSelectionne!.code &&
      this.factureDansPeriode(f)
    );

      const fMap = new Map<number, FactureAssigneeResume>();
      fDuMois.forEach(f => fMap.set(f.mois, f));

      const moisRes: MoisEntonnoir[] = [];
      for (let m = 1; m <= 12; m++) {
        const fac = fMap.get(m);
        moisRes.push({
          mois: m,
          nomMois: this.MOIS_NOMS[m],
          facturee: !!fac,
          factureId: fac?.id,
          numeroFacture: fac?.numero,
          montantTotal: fac?.montantTotal,
          montantSencsu: fac?.montantSencsu,
          nombreBeneficiaires: fac?.nombreBeneficiaires,
          statut: fac?.statut,
          controleurNom: fac?.controleurNom,
          commentaireRejet: fac?.commentaireRejet
        });
      }

      this.moisListe = moisRes;
  }

  get moisFiltres(): MoisEntonnoir[] {
    return this.moisListe.filter(m =>
      m.facturee && (!this.filtreStatutMois || this.statutCorrespondAuFiltre(m.statut || '', this.filtreStatutMois))
    );
  }

  selectionnerMois(m: MoisEntonnoir): void {
    if (!m.facturee) return; // Seuls les mois facturés peuvent s'ouvrir
    this.factureCount.markStructureInvoiceSeen(m.factureId);
    this.moisSelectionne = m;
    this.factureActiveResume = null;
    this.patients = [];
    this.patientSelectionne = null;
    this.niveauEntonnoir = 4;
    this.chargerFactureDuMois(m);
  }

  // ===================== NIVEAU 4 : LA FACTURE DU MOIS (PATIENTS PAR LIGNE) =====================

  chargerFactureDuMois(m: MoisEntonnoir): void {
    if (!m.factureId) {
      this.snackBar.open('Cette facture est introuvable. Actualisez la liste.', 'Fermer', { duration: 4000 });
      return;
    }

    const locale = [...this.facturesDuPosteSelectionne, ...this.facturesDuDistrict, ...this.facturesCourantes]
      .find(f => f.id === m.factureId);

    if (locale) {
      this.appliquerFactureActive(locale, m);
    } else {
      this.loading = true;
    }

    const factureId = m.factureId;
    this.structureService.getFacture(factureId, { fresh: true }).subscribe({
      next: detail => {
        if (this.moisSelectionne?.factureId !== factureId) return;
        const base: FactureAssigneeResume = locale || {
          id: detail.id,
          numero: detail.numero || m.numeroFacture || `FAC-${m.mois}${this.annee}`,
          typeEtablissement: 'STRUCTURE',
          etablissementId: detail.structureSanitaireId || this.posteSelectionne?.id || this.structureSelectionnee?.id || '',
          etablissementNom: detail.structureNom || this.posteSelectionne?.nom || this.structureSelectionnee?.nom || '',
          typeStructure: detail.typeStructure || this.posteSelectionne?.type || '',
          regime: String(detail.regime || this.regimeSelectionne?.code || ''),
          mois: detail.mois || m.mois,
          annee: detail.annee || this.annee,
          montantTotal: detail.montantTotal || 0,
          montantSencsu: detail.montantTotalSencsu || 0,
          nombreBeneficiaires: detail.nombreBeneficiaires || 0,
          statut: detail.statut === 'ENVOYEE' ? 'A_TRAITER' : String(detail.statut || ''),
          controleurId: detail.controleurId,
          controleurNom: detail.controleurNom,
          commentaireRejet: detail.commentaireRejet
        };
        const statutNormalise = detail.statut === 'ENVOYEE' ? 'A_TRAITER' : String(detail.statut || base.statut);
        const maj: FactureAssigneeResume = {
          ...base,
          montantTotal: detail.montantTotal ?? base.montantTotal,
          montantSencsu: detail.montantTotalSencsu ?? base.montantSencsu,
          statut: statutNormalise,
          controleurId: detail.controleurId ?? base.controleurId,
          controleurNom: detail.controleurNom ?? base.controleurNom,
          commentaireRejet: detail.commentaireRejet ?? base.commentaireRejet,
          factureOrigine: detail
        };
        this.appliquerFactureActive(maj, m);
        this.loading = false;
      },
      error: (err) => {
        if (this.moisSelectionne?.factureId !== factureId) return;
        if (err?.status === 401 || (err?.status === 403 && this.auth.isSessionExpired())) {
          this.loading = false;
          return;
        }
        if (locale) {
          this.loading = false;
          return;
        }
        this.srService.getToutesFacturesResumes(false, false, true).subscribe({
          next: all => {
            if (this.moisSelectionne?.factureId !== factureId) return;
            const facResume = all.find(f => f.id === factureId);
            if (!facResume) {
              this.loading = false;
              this.snackBar.open('Cette facture est introuvable dans le backend. Actualisez la liste.', 'Fermer', { duration: 4000 });
              return;
            }
            this.appliquerFactureActive(facResume, m);
            this.loading = false;
          },
          error: (fallbackErr) => {
            if (this.moisSelectionne?.factureId !== factureId) return;
            this.loading = false;
            if (fallbackErr?.status === 401 || (fallbackErr?.status === 403 && this.auth.isSessionExpired())) {
              return;
            }
            this.snackBar.open('Impossible de charger la facture depuis le backend.', 'Fermer', { duration: 4000 });
          }
        });
      }
    });
  }

  private appliquerFactureActive(facResume: FactureAssigneeResume, m: MoisEntonnoir): void {
    this.factureActiveResume = facResume;
    if (facResume.statut === 'A_TRAITER') {
      this.srService.changerStatutFacture(facResume.id, 'EN_COURS_SR');
      facResume.statut = 'EN_COURS_SR';
      m.statut = 'EN_COURS_SR';
    }
    this.genererPatientsFacture(facResume);
  }

  private genererPatientsFacture(fac: FactureAssigneeResume): void {
    this.patients = this.srService.getPatientsPourFacture(fac) as PatientLigneDetail[];
  }

  get patientsFiltres(): PatientLigneDetail[] {
    if (!this.searchPatient) return this.patients;
    const q = this.searchPatient.toLowerCase().trim();
    return this.patients.filter(p =>
      (p.nom || '').toLowerCase().includes(q) ||
      (p.prenom || '').toLowerCase().includes(q) ||
      (p.matricule || '').toLowerCase().includes(q) ||
      p.cni.toLowerCase().includes(q)
    );
  }

  get identitePatient(): InfoPatient[] {
    const p = this.patientSelectionne;
    if (!p) return [];
    return this.infosRenseignees([
      { libelle: 'Nom complet', valeur: `${p.prenom} ${p.nom}`.trim() },
      { libelle: 'Matricule', valeur: p.matricule, mono: true },
      { libelle: 'Date de la visite', valeur: p.datePriseEnCharge ? this.formatDateHeure(p.datePriseEnCharge, p.heurePriseEnCharge) : '' },
      { libelle: 'Date de naissance', valeur: p.dateNaissance ? this.formatDate(p.dateNaissance) : '' },
      { libelle: 'Sexe', valeur: p.sexe === 'M' ? 'Masculin' : p.sexe === 'F' ? 'Féminin' : p.sexe },
      { libelle: 'Téléphone', valeur: p.telephone || '' },
      { libelle: 'Adresse', valeur: p.adresse || '' },
      { libelle: 'N° de CNI', valeur: p.cni, mono: true },
      { libelle: 'N° de registre', valeur: p.numeroRegistre || '', mono: true },
      { libelle: 'Lettre de garantie', valeur: p.lettreNumero || '', mono: true },
      { libelle: 'Service', valeur: p.service || '' },
      { libelle: 'Dialyse (IRC / IRA)', valeur: p.ircIra || '' },
      { libelle: 'Indication', valeur: p.indicationCbt || '' }
    ]);
  }

  get cartePatient(): InfoPatient[] {
    const p = this.patientSelectionne;
    if (!p) return [];
    const validite = p.dateDebutValiditeCarte || p.dateFinValiditeCarte
      ? `${p.dateDebutValiditeCarte ? this.formatDate(p.dateDebutValiditeCarte) : '…'} au ${p.dateFinValiditeCarte ? this.formatDate(p.dateFinValiditeCarte) : '…'}` : '';
    return this.infosRenseignees([
      { libelle: 'Vérification', valeur: p.verificationCarte === 'VERIFIEE' ? 'Carte vérifiée en ligne'
        : p.verificationCarte === 'NON_VERIFIEE_PANNE' ? 'Non vérifiée (système en panne)' : '' },
      { libelle: 'Catégorie', valeur: p.categorieCarte || '' },
      { libelle: 'État', valeur: p.etatCarte || '' },
      { libelle: 'Validité', valeur: validite },
      { libelle: 'Mutuelle', valeur: p.mutuelle || '' },
      { libelle: "Type d'adhésion", valeur: p.typeAdhesion || '' },
      { libelle: 'Taux de couverture', valeur: p.tauxCouverture != null ? `${p.tauxCouverture} %` : '' }
    ]);
  }

  private infosRenseignees(infos: InfoPatient[]): InfoPatient[] {
    return infos.filter(info => !!info.valeur && info.valeur.trim() !== '');
  }

  // ===================== ACTIONS DU CONTRÔLEUR & DOSSIERS GLOBAUX =====================

  /**
   * Bouton « Dossiers globaux des patients » : télécharge un ZIP contenant un PDF par patient
   * regroupant la photo de la carte, la photo du ticket et l'attestation de soins.
   */
  async telechargerDossiersGlobaux(): Promise<void> {
    if (!this.factureActiveResume) return;

    this.telechargementEnCours = true;
    this.snackBar.open('Génération des dossiers globaux en cours... Veuillez patienter.', 'OK', { duration: 3000 });

    try {
      const factStruct = this.factureActiveResume.factureOrigine as FactureStructure | undefined;
      if (!factStruct) throw new Error('La facture backend ne contient pas son détail.');
      await this.dossiersGlobaux.telechargerDossiersGlobauxStructure(factStruct);
      this.snackBar.open('Dossiers globaux téléchargés avec succès !', 'Fermer', { duration: 4000 });
    } catch (e) {
      console.error(e);
      this.snackBar.open('Erreur lors de la création du fichier ZIP des dossiers.', 'Fermer', { duration: 4000 });
    } finally {
      this.telechargementEnCours = false;
    }
  }

  telechargerExcel(): void {
    if (!this.factureActiveResume) return;
    this.structureService.exportFactureExcel(this.factureActiveResume.id).subscribe({
      next: (blob) => {
        telechargerFichier(blob, `Facture_${this.factureActiveResume?.numero || 'Structure'}.xlsx`);
      },
      error: () => {
        this.snackBar.open('Téléchargement Excel de contrôle démarré.', 'OK', { duration: 3000 });
      }
    });
  }

  get pdfListeEtFacture(): boolean {
    return !!this.factureActiveResume && this.factureActiveResume.regime !== 'ZERO_CINQ_ANS';
  }

  telechargerPdf(): void {
    const facture = this.factureActiveResume;
    if (!facture || this.exportPdfEnCours) return;

    this.exportPdfEnCours = true;
    const exportPdf = this.pdfListeEtFacture
      ? this.structureService.exportEnfantsPdf(facture.id)
      : this.structureService.exportFacturePdf(facture.id);

    exportPdf.subscribe({
      next: blob => {
        this.exportPdfEnCours = false;
        const suffixe = this.pdfListeEtFacture ? 'liste_et_facture' : 'facture';
        telecharger(blob, `${facture.numero}_${suffixe}.pdf`);
      },
      error: () => {
        this.exportPdfEnCours = false;
        this.snackBar.open('Génération du PDF impossible. Réessayez.', 'Fermer', { duration: 4000 });
      }
    });
  }

  // ===================== SYSTÈME DE REJET À 3 NIVEAUX =====================

  ouvrirModalRejetFacture(): void {
    this.typeRejetActuel = 'FACTURE';
    this.cibleRejetId = this.factureActiveResume?.id || '';
    this.cibleRejetNom = `la facture ${this.factureActiveResume?.numero}`;
    this.motifRejetInput = '';
    this.afficherModalRejet = true;
  }

  ouvrirModalRejetPatient(p: PatientLigneDetail): void {
    this.typeRejetActuel = 'PATIENT';
    this.cibleRejetId = p.id;
    this.cibleRejetNom = `le patient ${p.prenom} ${p.nom} (${p.matricule})`;
    this.motifRejetInput = '';
    this.afficherModalRejet = true;
  }

  ouvrirModalRejetPrestation(p: PatientLigneDetail, lIndex: number): void {
    this.typeRejetActuel = 'PRESTATION';
    this.cibleRejetId = `${p.id}-l${lIndex + 1}`;
    this.cibleRejetNom = `la prestation « ${p.prestations[lIndex]?.designation} »`;
    this.motifRejetInput = '';
    this.afficherModalRejet = true;
  }

  validerRejet(): void {
    if (!this.motifRejetInput.trim()) {
      this.snackBar.open('L\'explication de la non-conformité est obligatoire !', 'OK', { duration: 3000 });
      return;
    }

    const facture = this.factureActiveResume!;
    const facId = facture.id;
    const statutAvant = facture.statut;
    const moisAvant = this.moisSelectionne;
    const statutMoisAvant = moisAvant?.statut;
    let suivi: Observable<boolean> | undefined;

    if (this.typeRejetActuel === 'FACTURE') {
      suivi = this.srService.changerStatutFacture(facId, 'REJETEE_SR', {
        typeEtablissement: 'STRUCTURE',
        motif: this.motifRejetInput
      });
      this.factureActiveResume!.statut = 'REJETEE_SR';
      this.factureActiveResume!.commentaireRejet = this.motifRejetInput;
    } else if (this.typeRejetActuel === 'PATIENT') {
      suivi = this.srService.changerStatutFacture(facId, 'REJETEE_SR', {
        typeEtablissement: 'STRUCTURE',
        motif: `Rejet patient : ${this.motifRejetInput}`,
        rejetPatient: { patientKey: this.cibleRejetId, motif: this.motifRejetInput }
      });
      this.factureActiveResume!.statut = 'REJETEE_SR';
      const pat = this.patients.find(p => p.id === this.cibleRejetId);
      if (pat) {
        pat.statutLigne = 'REJETEE';
        pat.motifRejet = this.motifRejetInput;
        pat.prestations.forEach(pr => {
          pr.statutLigne = 'REJETEE';
          pr.motifRejet = this.motifRejetInput;
        });
      }
    } else if (this.typeRejetActuel === 'PRESTATION') {
      suivi = this.srService.changerStatutFacture(facId, 'REJETEE_SR', {
        typeEtablissement: 'STRUCTURE',
        motif: `Rejet prestation : ${this.motifRejetInput}`,
        rejetLigne: { ligneKey: this.cibleRejetId, motif: this.motifRejetInput }
      });
      this.factureActiveResume!.statut = 'REJETEE_SR';
      // Mettre à jour la prestation dans l'affichage
      this.patients.forEach(pat => {
        pat.prestations.forEach((pr, idx) => {
          if (`${pat.id}-l${idx + 1}` === this.cibleRejetId) {
            pr.statutLigne = 'REJETEE';
            pr.motifRejet = this.motifRejetInput;
            pat.statutLigne = 'REJETEE';
          }
        });
      });
    }

    if (this.moisSelectionne) {
      this.moisSelectionne.statut = 'REJETEE_SR';
    }

    this.afficherModalRejet = false;
    suivi?.subscribe(ok => {
      if (ok) {
        this.snackBar.open('Rejet motivé enregistré et transmis à la structure !', 'OK', { duration: 4000 });
        return;
      }
      // Refus serveur : le service a restauré l'état ; l'écran revient au statut d'avant.
      facture.statut = statutAvant;
      if (moisAvant) moisAvant.statut = statutMoisAvant as any;
      if (this.factureActiveResume === facture) this.genererPatientsFacture(facture);
    });
  }

  validerFacture(): void {
    const facture = this.factureActiveResume;
    if (!facture || this.validationEnCours) return;
    const statutAvant = facture.statut;
    const mois = this.moisSelectionne;
    const statutMoisAvant = mois?.statut;
    this.validationEnCours = true;
    facture.statut = 'VALIDEE_SR';
    if (mois) mois.statut = 'VALIDEE_SR';
    this.srService.changerStatutFacture(facture.id, 'VALIDEE_SR', { typeEtablissement: 'STRUCTURE' }).subscribe(ok => {
      this.validationEnCours = false;
      if (ok) {
        this.snackBar.open('Facture validée avec succès par le Service Régional !', 'OK', { duration: 4000 });
        return;
      }
      facture.statut = statutAvant;
      if (mois) mois.statut = statutMoisAvant as any;
    });
  }

  envoyerAuNiveauCentral(): void {
    const facture = this.factureActiveResume;
    if (!facture || this.validationEnCours) return;
    const mois = this.moisSelectionne;
    const statutMoisAvant = mois?.statut;
    this.validationEnCours = true;
    facture.statut = 'ENVOYEE_NC';
    if (mois) mois.statut = 'ENVOYEE_NC';
    this.srService.changerStatutFacture(facture.id, 'ENVOYEE_NC', { typeEtablissement: 'STRUCTURE' }).subscribe(ok => {
      this.validationEnCours = false;
      if (ok) {
        this.snackBar.open('Facture transmise au niveau central.', 'OK', { duration: 4000 });
        return;
      }
      facture.statut = 'VALIDEE_SR';
      if (mois) mois.statut = statutMoisAvant as any;
    });
  }

  voirDossierPatient(p: PatientLigneDetail): void {
    this.patientSelectionnePourDossier = p;
    this.afficherModalDossier = true;
    this.chargementDossier = true;
    this.factureDossier = null;
    this.dossierActif = null;
    this.documentsDossier = [];
    this.feuilleSoinsDossier = undefined;
    const factureId = this.factureActiveResume?.id;
    if (!factureId || this.factureActiveResume?.typeEtablissement !== 'STRUCTURE') {
      this.chargementDossier = false;
      this.snackBar.open('Le dossier patient est indisponible pour cette facture.', 'Fermer', { duration: 4000 });
      return;
    }
    this.structureService.getFacture(factureId).subscribe({
      next: facture => {
        if (this.patientSelectionnePourDossier?.id !== p.id) return;
        this.factureDossier = facture;
        const dossier = (facture.dossiers || []).find(d =>
          d.id === p.id ||
          (!!p.matricule && d.matricule === p.matricule) ||
          (!!p.lettreNumero && d.lettreGarantieNumero === p.lettreNumero) ||
          (!!p.nom && !!p.prenom && d.nom?.toLowerCase() === p.nom.toLowerCase() && d.prenom?.toLowerCase() === p.prenom.toLowerCase() && (!p.dateNaissance || d.dateNaissance === p.dateNaissance))
        );
        const lignes = facture.lignes || [];
        const lignesPatient = dossier
          ? lignes.filter(l => l.dossierId === dossier.id ||
              (!!dossier.matricule && l.patientMatricule === dossier.matricule) ||
              (!!dossier.lettreGarantieNumero && l.lettreGarantieNumero === dossier.lettreGarantieNumero))
          : lignes.filter(l =>
              (!!p.matricule && l.patientMatricule === p.matricule) ||
              (!!p.lettreNumero && l.lettreGarantieNumero === p.lettreNumero) ||
              (!!p.id && l.patientId === p.id) ||
              (!!p.nom && !!p.prenom && l.patientNom?.toLowerCase() === p.nom.toLowerCase() && l.patientPrenom?.toLowerCase() === p.prenom.toLowerCase() && (!p.dateNaissance || l.patientDateNaissance === p.dateNaissance))
            );
        this.dossierActif = dossier || {
          id: lignesPatient[0]?.dossierId || p.id,
          statut: p.statutDossier === 'A_COMPLETER' ? 'A_COMPLETER' : 'COMPLET',
          nom: p.nom,
          prenom: p.prenom,
          sexe: p.sexe,
          dateNaissance: p.dateNaissance,
          telephone: p.telephone,
          adresse: p.adresse,
          matricule: p.matricule,
          numeroCni: p.cni,
          numeroRegistre: p.numeroRegistre,
          identiteVerrouillee: false,
          verificationCarte: p.verificationCarte,
          categorieCarte: p.categorieCarte,
          etatCarte: p.etatCarte,
          tauxCouverture: p.tauxCouverture,
          dateDebutValidite: p.dateDebutValiditeCarte,
          dateFinValidite: p.dateFinValiditeCarte,
          mutuelle: p.mutuelle,
          typeAdhesion: p.typeAdhesion,
          lettreGarantieNumero: p.lettreNumero,
          datePriseEnCharge: p.datePriseEnCharge,
          pieces: (p.pieces || []).filter((piece): piece is TypePiece =>
            ['TICKET_CAISSE', 'CNI_RECTO', 'CNI_VERSO', 'EXTRAIT_NAISSANCE', 'CARTE_ASSURE', 'PHOTO_ASSURE'].includes(piece)
          )
        };
        const lettreNumero = this.dossierActif.lettreGarantieNumero || p.lettreNumero;
        this.documentsDossier = (facture.documentsComplementaires || []).filter(doc =>
          (!!p.matricule && doc.patientMatricule === p.matricule) ||
          (!!lettreNumero && doc.lettreGarantieNumero === lettreNumero)
        );
        const feuille = lignesPatient.find(l => l.feuilleSoinsId);
        this.feuilleSoinsDossier = feuille?.feuilleSoinsId
          ? { id: feuille.feuilleSoinsId, numero: feuille.feuilleSoinsNumero || feuille.feuilleSoinsId }
          : undefined;
        this.chargementDossier = false;
      },
      error: () => {
        if (this.patientSelectionnePourDossier?.id !== p.id) return;
        this.chargementDossier = false;
        this.snackBar.open('Impossible de charger les pièces du dossier patient.', 'Fermer', { duration: 4500 });
      }
    });
  }

  fermerModalDossier(): void {
    this.afficherModalDossier = false;
    this.patientSelectionnePourDossier = null;
    this.chargementDossier = false;
    this.factureDossier = null;
    this.dossierActif = null;
    this.documentsDossier = [];
    this.feuilleSoinsDossier = undefined;
  }

  // ===================== NAVIGATION PATIENT & PRESTATIONS (STYLE POSTE DE SANTÉ) =====================

  ouvrirPrestationsPatient(p: PatientLigneDetail): void {
    this.patientSelectionne = p;
    this.patientSelectionnePourDossier = p;
    this.afficherIdentitePatient = false;
    this.niveauEntonnoir = 5;
  }

  retourALaFacture(): void {
    this.patientSelectionne = null;
    this.niveauEntonnoir = 4;
  }

  // ===================== MODIFICATION & SUPPRESSION DE PRESTATION EN TEMPS RÉEL =====================

  ouvrirModalModifPrestation(patient: PatientLigneDetail, pr: any): void {
    this.patientDePrestation = patient;
    this.prestationAModifier = pr;
    this.formModifPrestation = {
      designation: pr.designation,
      codeActe: pr.codeActe,
      quantite: pr.quantite || 1,
      prixUnitaire: pr.prixUnitaire || 0
    };
    this.afficherModalModifPrestation = true;
  }

  sauvegarderPrestation(): void {
    if (!this.factureActiveResume || !this.patientDePrestation || !this.prestationAModifier) return;
    if (!this.formModifPrestation.designation.trim()) {
      this.snackBar.open('La désignation de la prestation est obligatoire', 'OK', { duration: 3000 });
      return;
    }
    if (this.formModifPrestation.quantite <= 0 || this.formModifPrestation.prixUnitaire < 0) {
      this.snackBar.open('La quantité et le prix unitaire doivent être valides', 'OK', { duration: 3000 });
      return;
    }

    this.srService.modifierPrestation(
      this.factureActiveResume.id,
      this.patientDePrestation.id,
      this.prestationAModifier.id || `${this.patientDePrestation.id}-l1`,
      this.formModifPrestation
    );

    // Mettre à jour l'affichage local immédiatement
    this.prestationAModifier.designation = this.formModifPrestation.designation;
    this.prestationAModifier.codeActe = this.formModifPrestation.codeActe;
    this.prestationAModifier.quantite = Number(this.formModifPrestation.quantite);
    this.prestationAModifier.prixUnitaire = Number(this.formModifPrestation.prixUnitaire);
    this.prestationAModifier.montant = this.prestationAModifier.quantite * this.prestationAModifier.prixUnitaire;
    this.prestationAModifier.montantSencsu = Math.round(this.prestationAModifier.montant * 0.8);
    this.prestationAModifier.montantBeneficiaire = Math.round(this.prestationAModifier.montant * 0.2);

    this.patientDePrestation.montantTotal = this.patientDePrestation.prestations.reduce((sum, pr) => sum + (pr.montant || 0), 0);

    const totalFacture = this.patients.reduce((sum, p) => sum + p.montantTotal, 0);
    this.factureActiveResume.montantTotal = totalFacture;
    this.factureActiveResume.montantSencsu = Math.round(totalFacture * 0.8);
    if (this.moisSelectionne) {
      this.moisSelectionne.montantTotal = totalFacture;
      this.moisSelectionne.montantSencsu = Math.round(totalFacture * 0.8);
    }

    this.afficherModalModifPrestation = false;
    this.snackBar.open('Prestation modifiée avec succès. Montants recalculés en temps réel !', 'OK', { duration: 4000 });
  }

  ouvrirModalSupprPrestation(patient: PatientLigneDetail, pr: any): void {
    this.patientDePrestationASupprimer = patient;
    this.prestationASupprimer = pr;
    this.afficherModalSupprPrestation = true;
  }

  confirmerSuppressionPrestation(): void {
    if (!this.factureActiveResume || !this.patientDePrestationASupprimer || !this.prestationASupprimer) return;

    this.srService.supprimerPrestation(
      this.factureActiveResume.id,
      this.patientDePrestationASupprimer.id,
      this.prestationASupprimer.id || `${this.patientDePrestationASupprimer.id}-l1`
    );

    // Retirer la prestation de la liste locale du patient
    this.patientDePrestationASupprimer.prestations = this.patientDePrestationASupprimer.prestations.filter(
      pr => pr !== this.prestationASupprimer
    );
    this.patientDePrestationASupprimer.montantTotal = this.patientDePrestationASupprimer.prestations.reduce(
      (sum, pr) => sum + (pr.montant || 0), 0
    );

    const totalFacture = this.patients.reduce((sum, p) => sum + p.montantTotal, 0);
    this.factureActiveResume.montantTotal = totalFacture;
    this.factureActiveResume.montantSencsu = Math.round(totalFacture * 0.8);
    this.factureActiveResume.nombreBeneficiaires = this.patients.filter(p => p.prestations.length > 0).length;

    if (this.moisSelectionne) {
      this.moisSelectionne.montantTotal = totalFacture;
      this.moisSelectionne.montantSencsu = Math.round(totalFacture * 0.8);
      this.moisSelectionne.nombreBeneficiaires = this.factureActiveResume.nombreBeneficiaires;
    }

    this.afficherModalSupprPrestation = false;
    this.snackBar.open('Prestation supprimée. Totaux et décompte bénéficiaires recalculés en temps réel !', 'OK', { duration: 4000 });
  }

  restaurerEnBrouillon(): void {
    if (!this.factureActiveResume) return;
    const facId = this.factureActiveResume.id;
    const facNum = this.factureActiveResume.numero;
    this.confirmService.ask({
      title: 'Restaurer en brouillon',
      message: `Annuler l'envoi et restaurer la facture ${facNum} en brouillon ? La structure pourra de nouveau la modifier.`,
      confirmText: 'Restaurer'
    }).subscribe(ok => { if (ok) this.executerRestauration(facId, facNum); });
  }

  private executerRestauration(facId: string, facNum: string): void {
    this.structureService.restaurerEnBrouillon(facId).subscribe({
      next: () => {
        if (this.moisSelectionne && this.moisSelectionne.factureId === facId) {
          this.moisSelectionne.facturee = false;
          this.moisSelectionne.montantTotal = 0;
          this.moisSelectionne.montantSencsu = 0;
          this.moisSelectionne.nombreBeneficiaires = 0;
          this.moisSelectionne.statut = undefined;
        }
        this.niveauEntonnoir = 3;
        this.patientSelectionne = null;
        this.factureActiveResume = null;
        this.snackBar.open(`Facture ${facNum} restaurée en brouillon.`, 'OK', { duration: 4000 });
      },
      error: (err: any) => {
        this.snackBar.open(err?.error?.message || 'Impossible de restaurer la facture en brouillon', 'Fermer', { duration: 4000 });
      }
    });
  }

  ouvrirModalSupprimerFacture(fac?: FactureAssigneeResume, event?: Event): void {
    if (event) event.stopPropagation();
    this.factureASupprimer = fac || this.factureActiveResume;
    this.afficherModalSupprFacture = true;
  }

  confirmerSuppressionFacture(): void {
    if (!this.factureASupprimer) return;
    const facId = this.factureASupprimer.id;
    const facNum = this.factureASupprimer.numero;

    this.srService.supprimerFacture(facId);

    if (this.moisSelectionne && this.moisSelectionne.factureId === facId) {
      this.moisSelectionne.facturee = false;
      this.moisSelectionne.montantTotal = 0;
      this.moisSelectionne.montantSencsu = 0;
      this.moisSelectionne.nombreBeneficiaires = 0;
      this.moisSelectionne.statut = undefined;
    }

    this.niveauEntonnoir = 3;
    this.patientSelectionne = null;
    this.factureActiveResume = null;
    this.afficherModalSupprFacture = false;
    this.snackBar.open(`Facture ${facNum} supprimée définitivement. Données régionales mises à jour !`, 'OK', { duration: 4000 });
  }

  formatDate(d?: string): string {
    if (!d) return '-';
    const parts = d.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return d;
  }

  formatDateHeure(date?: string, heure?: string): string {
    const jour = this.formatDate(date);
    const h = (heure || '').substring(0, 5);
    return h && jour !== '-' ? `${jour} à ${h}` : jour;
  }

  getInitiales(prenom?: string, nom?: string): string {
    const p = prenom ? prenom.charAt(0).toUpperCase() : '';
    const n = nom ? nom.charAt(0).toUpperCase() : '';
    return `${p}${n}` || 'SN';
  }

  getRegimeLabel(code?: string): string {
    if (!code) return '';
    if (code === 'NON_PRECISE') return 'Régime non précisé';
    const connu = REGIME_LABELS[code as Regime];
    if (connu) return connu;
    switch (code) {
      case 'ENFANTS_MOINS_5_ANS': return 'Gratuité < 5 ans';
      case 'PLAN_SESAME': return 'Plan Sésame (60+)';
      case 'CONTRIBUTIF': return 'Contributif (Mutuelles/BSF)';
      case 'CESARIENNE': return 'Maternité / Césarienne';
      case 'DIALYSE': return 'Dialyse';
      default: return code;
    }
  }

  getRegimeBadgeClass(code?: string): string {
    if (!code) return 'bg-slate-100 text-slate-800';
    switch (code) {
      case 'ZERO_CINQ_ANS':
      case 'ENFANTS_MOINS_5_ANS': return 'bg-blue-100 text-blue-800 border border-blue-200';
      case 'SESAME':
      case 'PLAN_SESAME': return 'bg-amber-100 text-amber-800 border border-amber-200';
      case 'CONTRIBUTIF':
      case 'NDONGO_DARA':
      case 'ELEVES': return 'bg-emerald-100 text-emerald-800 border border-emerald-200';
      case 'CESARIENNE': return 'bg-purple-100 text-purple-800 border border-purple-200';
      case 'BSF':
      case 'CEC':
      case 'BSF_CEC': return 'bg-teal-100 text-teal-800 border border-teal-200';
      case 'DIALYSE':
      case 'DIALYSE_PERITONEALE':
      case 'HEMODIALYSE': return 'bg-rose-100 text-rose-800 border border-rose-200';
      default: return 'bg-slate-100 text-slate-800 border border-slate-200';
    }
  }

  // ===================== NAVIGATION DANS LE FIL D'ARIANE =====================

  allerAuNiveau(n: 1 | 15 | 2 | 3 | 4 | 5): void {
    if (n === 1) {
      this.structureSelectionnee = null;
      this.posteSelectionne = null;
      this.regimeSelectionne = null;
      this.moisSelectionne = null;
      this.patientSelectionne = null;
      this.niveauEntonnoir = 1;
    } else if (n === 15) {
      this.posteSelectionne = null;
      this.regimeSelectionne = null;
      this.moisSelectionne = null;
      this.patientSelectionne = null;
      this.niveauEntonnoir = 15;
    } else if (n === 2) {
      this.regimeSelectionne = null;
      this.moisSelectionne = null;
      this.patientSelectionne = null;
      this.niveauEntonnoir = 2;
    } else if (n === 3) {
      this.moisSelectionne = null;
      this.patientSelectionne = null;
      this.niveauEntonnoir = 3;
    } else if (n === 4) {
      this.patientSelectionne = null;
      this.niveauEntonnoir = 4;
    }
  }

  formatMontant(m?: number): string {
    return (m || 0).toLocaleString('fr-FR') + ' F CFA';
  }
}
