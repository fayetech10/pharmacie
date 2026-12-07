import { Component, OnInit, ViewChild } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Observable } from 'rxjs';
import { last } from 'rxjs/operators';
import { StructureService } from '../../../core/services/structure.service';
import { FactureStructure } from '../../../core/models/structure.model';
import { Regime } from '../../../core/models/bcsu.model';
import { ConfirmService } from '../../../core/services/confirm.service';
import { AuthService } from '../../../core/services/auth.service';
import { apparenceStatut, factureModifiable, supprimableParServiceRegional } from '../../../core/models/statuts';
import { finDuMoisAtteinte } from '../../../core/utils/fin-de-mois';
import { StatusBadgeComponent } from '../../../shared/status-badge/status-badge.component';
import { RegimeBadgeComponent } from '../../../shared/regime-badge/regime-badge.component';
import {
  LignePatientListe, ListePatientsFactureComponent, PositionListe
} from '../../../shared/liste-patients-facture/liste-patients-facture.component';
import { EtatListe, EtatListeService } from '../../../shared/pagination/etat-liste.service';
import {
  EchelonPointage, MOIS, VisiteFacture, aUnPdf, avancementPointage, cheminFacture, estContributif, estForfaitaire, exigeCartePoste,
  libelleRegimePoste, lignesPatients, nombrePatients, telecharger, visiteCorrespond, visiteVerifiee, visitesFacture
} from '../../espace-poste/poste-facturation';

type FiltrePointage = 'tous' | 'a_verifier' | 'verifies';

/**
 * Détail d'une facture de point de soins, pour tous les rôles qui la lisent : la structure
 * qui l'a saisie (centre), le centre qui valide celle d'un poste, le service régional et le
 * niveau central. Même présentation que la facture du poste : en-tête et circuit de
 * validation, bandeau des totaux, puis la liste des patients — un tableau sans en-tête, une
 * ligne par visite (nom et prénom, date, matricule). Un clic ouvre l'écran du patient
 * (prestations, dossier, pointage « vérifié », corrections de la structure émettrice).
 */
@Component({
  selector: 'app-facture-structure-detail',
  standalone: true,
  imports: [ListePatientsFactureComponent, CommonModule, RouterModule, FormsModule,
    MatIconModule, MatMenuModule, MatSnackBarModule, MatProgressSpinnerModule, StatusBadgeComponent, RegimeBadgeComponent],
  templateUrl: './facture-structure-detail.component.html'
})
export class FactureStructureDetailComponent implements OnInit {
  readonly libelleRegime = libelleRegimePoste;

  facture: FactureStructure | null = null;
  /** Une entrée par visite (dossier, ou lettre de garantie pour les anciennes saisies). */
  visites: VisiteFacture[] = [];
  /** Lignes de la liste des patients, après recherche et filtre de pointage. */
  lignes: LignePatientListe[] = [];
  loading = true;
  loadError = '';
  busy = false;
  exporting = false;
  recherche = '';
  /** Page, recherche et défilement retrouvés en revenant d'un patient. */
  etatRetour?: EtatListe;

  @ViewChild(ListePatientsFactureComponent) liste?: ListePatientsFactureComponent;

  constructor(
    private route: ActivatedRoute,
    private location: Location,
    private structureService: StructureService,
    private snackBar: MatSnackBar,
    private confirm: ConfirmService,
    public auth: AuthService,
    private etatListe: EtatListeService
  ) {}

  ngOnInit() {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.loading = false;
      this.loadError = 'Identifiant de facture manquant.';
      return;
    }
    this.etatRetour = this.etatListe.reprendre(this.cleEtat(id));
    this.recherche = this.etatRetour?.recherche || '';
    this.filtrePointage = (this.etatRetour?.filtre as FiltrePointage) || 'tous';
    this.load(id);
  }

  private load(id: string) {
    this.loading = true;
    this.loadError = '';
    this.structureService.getFacture(id).pipe(last()).subscribe({
      next: f => {
        this.appliquer(f);
        this.loading = false;
        EtatListeService.defiler(this.etatRetour);
      },
      error: err => {
        this.loading = false;
        if (err?.status === 401 || (err?.status === 403 && this.auth.isSessionExpired())) {
          return;
        }
        this.loadError = err?.status === 0
          ? 'Impossible de joindre le serveur. Vérifiez votre connexion puis réessayez.'
          : err?.error?.message || 'Le chargement de la facture a échoué. Réessayez.';
      }
    });
  }

  recharger() {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) this.load(id);
  }

  private appliquer(f: FactureStructure) {
    this.facture = f;
    this.visites = visitesFacture(f);
    this.filtrer();
  }

  // ══════════════════════════ droits ══════════════════════════

  get canSend(): boolean {
    return !!this.facture && factureModifiable(this.facture.statut);
  }

  /** La structure émettrice peut corriger ses saisies AVANT l'envoi (ou après rejet). */
  get canEditLines(): boolean {
    return this.auth.isStructureSanitaire() && this.canSend
      && this.auth.getCurrentUser()?.structureSanitaireId === this.facture?.structureSanitaireId;
  }

  get canEnvoyer(): boolean {
    return this.canEditLines && (this.facture?.lignes?.length || 0) > 0 && !this.facture?.nombreDossiersACompleter;
  }

  /** « Envoyer maintenant » n'apparaît qu'à la fin du mois facturé. */
  get finDuMois(): boolean {
    return finDuMoisAtteinte(this.facture?.mois, this.facture?.annee);
  }

  /** Le service régional valide ou rejette une facture reçue (ENVOYEE). */
  get canReview(): boolean {
    return !!this.facture && this.facture.statut === 'ENVOYEE' && this.auth.isServiceRegional();
  }

  /** Le service régional transmet au niveau central une facture qu'il a validée. */
  get canTransmettre(): boolean {
    return !!this.facture && this.facture.statut === 'VALIDEE_SR' && this.auth.isServiceRegional();
  }

  /** Après un rejet du central, le service régional la renvoie à la structure ou au central. */
  get canRelayerRejetCentral(): boolean {
    return !!this.facture && this.facture.statut === 'REJETEE_NC' && this.auth.isServiceRegional();
  }

  /** Le niveau central valide ou rejette une facture que le service régional lui a transmise. */
  get canReviewCentral(): boolean {
    return !!this.facture && this.facture.statut === 'ENVOYEE_NC' && this.auth.isServiceCentral();
  }

  /** Le niveau central enregistre le paiement d'une facture qu'il a validée. */
  get canPayer(): boolean {
    return !!this.facture && this.facture.statut === 'VALIDEE_NC' && this.auth.isServiceCentral();
  }

  /**
   * Le DISTRICT valide ou rejette la facture d'un poste de son district (SOUMISE_CS) — rôle
   * tenu par le centre de rattachement jusqu'au 08/10/2026.
   */
  get canReviewPoste(): boolean {
    return !!this.facture && this.facture.statut === 'SOUMISE_CS' && this.auth.aCapaciteDistrict();
  }

  /**
   * Le service régional supprime une facture de sa région, brouillon compris, tant que le
   * niveau central ne l'a pas validée (23/10/2026). Ses patients et prestations se retirent,
   * eux, depuis l'écran du patient.
   */
  get canSupprimer(): boolean {
    return !!this.facture && this.auth.isServiceRegional() && supprimableParServiceRegional(this.facture.statut);
  }

  // ══════════════════════════ pointage des patients ══════════════════════════

  /**
   * Échelon qui pointe en ce moment : le centre pendant la validation de la facture d'un
   * poste, le service régional pendant la sienne. Le pointage lui-même se fait sur l'écran
   * du patient ; la liste en montre l'avancement et filtre dessus.
   */
  get echelonPointage(): EchelonPointage | null {
    if (this.canReviewPoste) return 'centre';
    if (this.canReview) return 'region';
    return null;
  }

  /** Filtre de la liste pendant le pointage. */
  filtrePointage: FiltrePointage = 'tous';
  readonly filtresPointage = [
    { cle: 'tous' as const, libelle: 'Tous' },
    { cle: 'a_verifier' as const, libelle: 'À vérifier' },
    { cle: 'verifies' as const, libelle: 'Vérifiés' }
  ];

  /** Avancement du pointage de l'échelon courant, en patients distincts. */
  get pointage(): { faits: number; total: number } {
    const echelon = this.echelonPointage;
    return echelon ? avancementPointage(this.facture, echelon) : { faits: 0, total: 0 };
  }

  choisirFiltrePointage(filtre: FiltrePointage) {
    this.filtrePointage = filtre;
    this.filtrer(true);
  }

  /** Avant de valider : signaler les patients que l'échelon n'a pas pointés. */
  private avertissementPointage(): string {
    const { faits, total } = this.pointage;
    const restants = total - faits;
    return restants > 0
      ? ` Attention : ${restants} patient(s) sur ${total} n'ont pas été pointés « vérifiés ».`
      : (total > 0 ? ` Les ${total} patients ont été vérifiés.` : '');
  }

  // ══════════════════════════ état dérivé ══════════════════════════

  get rejetee(): boolean {
    const s = this.facture?.statut;
    return s === 'REJETEE_CS' || s === 'REJETEE_SR' || s === 'REJETEE_NC';
  }

  get tauxSencsu(): number {
    return estContributif(this.facture?.regime) ? 80 : 100;
  }

  get aUnPdf(): boolean {
    return aUnPdf(this.facture?.regime);
  }

  get periode(): string {
    return this.facture ? `${MOIS[this.facture.mois] || ''} ${this.facture.annee}` : '';
  }

  get destinationEnvoi(): string {
    // Un poste n'envoie au district que le 0-5 ans (09/10/2026) ; les autres régimes vont au SR.
    return this.auth.isPosteDeSante() && this.facture?.regime === 'ZERO_CINQ_ANS'
      ? 'au district' : 'au service régional';
  }

  /** Patients distincts (un patient revenu dans le mois compte une fois). */
  get nombrePatients(): number {
    return nombrePatients(this.facture) || this.visites.length;
  }

  /** Nombre de dossiers patients marqués « rejetés » par l'échelon courant. */
  get nbRejetes(): number {
    const dossiers = this.facture?.dossiers;
    if (!dossiers?.length) return 0;
    if (this.canReviewPoste) return dossiers.filter(d => !!d.rejeteCentreLe).length;
    if (this.canReview)      return dossiers.filter(d => !!d.rejeteRegionLe).length;
    return 0;
  }

  /** Aperçu fidèle des motifs qui seront agrégés par le backend au renvoi. */
  private apercuMotifsRejet(district: boolean): string {
    const dossiers = (this.facture?.dossiers || []).filter(d =>
      district ? !!d.rejeteCentreLe : !!d.rejeteRegionLe);
    const lignes = dossiers.slice(0, 4).map(d => {
      const nom = [d.prenom, d.nom].filter(Boolean).join(' ').trim() || 'Patient sans nom';
      const motif = (district ? d.rejeteCentreMotif : d.rejeteRegionMotif)?.trim() || 'Motif manquant';
      const motifCourt = motif.length > 110 ? `${motif.slice(0, 107).trimEnd()}…` : motif;
      return `• ${nom} — ${motifCourt}`;
    });
    if (dossiers.length > lignes.length) lignes.push(`… et ${dossiers.length - lignes.length} autre(s)`);
    return lignes.join('\n');
  }

  // ══════════════════════════ liste des patients ══════════════════════════

  /** Recalcule la liste affichée (chargement, recherche, filtre de pointage). */
  filtrer(premierePage = false) {
    if (!this.facture) return;
    const echelon = this.echelonPointage;
    let retenues = this.visites.filter(v => visiteCorrespond(v, this.recherche));
    if (echelon && this.filtrePointage !== 'tous') {
      const voulu = this.filtrePointage === 'verifies';
      retenues = retenues.filter(v => !!v.dossier && visiteVerifiee(v, echelon) === voulu);
    }
    this.lignes = lignesPatients(retenues, cheminFacture('structure', this.facture.id),
      { aCarte: exigeCartePoste(this.facture.regime), echelon });
    if (premierePage) this.liste?.premierePage();
  }

  get messageVide(): string {
    if (!this.visites.length) return 'Aucun patient sur cette facture.';
    return 'Aucun patient ne correspond à ce filtre.';
  }

  private cleEtat(id: string): string {
    return 'facture-structure:' + id;
  }

  /** Un patient s'ouvre : on note où en est la liste, pour y revenir. */
  memoriserPosition(position: PositionListe) {
    if (!this.facture) return;
    this.etatListe.memoriser(this.cleEtat(this.facture.id),
      { ...position, recherche: this.recherche, filtre: this.filtrePointage, defilement: window.scrollY });
  }

  // ══════════════════════════ navigation et documents ══════════════════════════

  retour() {
    this.location.back();
  }

  exporterExcel() {
    const f = this.facture!;
    this.exporting = true;
    this.structureService.exportFactureExcel(f.id).subscribe({
      next: blob => { this.exporting = false; telecharger(blob, `Facture_${f.numero}.xlsx`); },
      error: err => { this.exporting = false; this.erreur(err); }
    });
  }

  exporterPdf() {
    const f = this.facture!;
    this.exporting = true;
    this.structureService.exportFacturePdf(f.id).subscribe({
      next: blob => { this.exporting = false; telecharger(blob, `Facture_${f.numero}.pdf`); },
      error: err => { this.exporting = false; this.erreur(err); }
    });
  }

  /** Tous les rǸgimes sauf 0-5 ans ont la page de garde + liste nominative. */
  get estEnfants(): boolean {
    return !estForfaitaire(this.facture?.regime);
  }

  exporterEnfantsPdf() {
    const f = this.facture!;
    this.exporting = true;
    this.structureService.exportEnfantsPdf(f.id).subscribe({
      next: blob => { this.exporting = false; telecharger(blob, `Liste_et_facture_enfants_5ans_${f.numero}.pdf`); },
      error: err => { this.exporting = false; this.erreur(err); }
    });
  }

  // ══════════════════════════ circuit de validation ══════════════════════════

  envoyer() {
    this.confirm.ask({
      title: 'Envoyer la facture',
      message: `La facture sera transmise ${this.destinationEnvoi}. Elle ne pourra plus être modifiée, sauf rejet.`,
      confirmText: 'Envoyer'
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.envoyerFacture(this.facture!.id), `Facture envoyée ${this.destinationEnvoi}.`);
    });
  }

  valider() {
    this.confirm.ask({
      title: 'Valider la facture',
      message: 'Confirmez la validation de cette facture.' + this.avertissementPointage(),
      confirmText: 'Valider'
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.validerFacture(this.facture!.id), 'Facture validée.');
    });
  }

  rejeter() {
    this.confirm.ask({
      title: 'Renvoyer la facture à la structure',
      message: `${this.nbRejetes} patient(s) rejeté(s) seront renvoyés à la structure pour correction. `
        + 'Vérifiez les motifs qui accompagneront la facture :\n\n'
        + this.apercuMotifsRejet(false),
      confirmText: 'Renvoyer',
      danger: true
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.rejeterFacture(this.facture!.id, ''), 'Facture renvoyée à la structure.');
    });
  }

  validerPoste() {
    this.confirm.ask({
      title: 'Valider la facture du poste',
      message: 'Confirmez la validation de cette facture. Elle sera transmise au service régional.'
        + this.avertissementPointage(),
      confirmText: 'Valider'
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.validerFacturePoste(this.facture!.id), 'Facture validée et transmise.');
    });
  }

  rejeterPoste() {
    this.confirm.ask({
      title: 'Renvoyer la facture au poste',
      message: `${this.nbRejetes} patient(s) rejeté(s) seront renvoyés au poste de santé pour correction. `
        + 'Vérifiez les motifs qui accompagneront la facture :\n\n'
        + this.apercuMotifsRejet(true),
      confirmText: 'Renvoyer',
      danger: true
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.rejeterFacturePoste(this.facture!.id, ''), 'Facture renvoyée au poste.');
    });
  }

  // ══════════════════ transmission et étape niveau central ══════════════════

  transmettreAuCentral() {
    this.confirm.ask({
      title: 'Transmettre au niveau central',
      message: 'Transmettre cette facture validée au niveau central ? Elle apparaîtra dans ses factures reçues.',
      confirmText: 'Transmettre'
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.transmettreAuCentral(this.facture!.id), 'Facture transmise au niveau central.');
    });
  }

  validerParCentral() {
    this.confirm.ask({
      title: 'Valider la facture',
      message: `Valider la facture ${this.facture!.numero} de ${this.facture!.structureNom} (${this.periode}) ? `
        + 'Elle pourra ensuite être payée.',
      confirmText: 'Valider'
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.validerParCentral(this.facture!.id), 'Facture validée par le niveau central.');
    });
  }

  rejeterParCentral() {
    this.confirm.prompt({
      title: 'Rejeter la facture',
      message: 'La facture repartira au service régional, qui la renverra à la structure ou vous la retransmettra.',
      label: 'Motif du rejet',
      placeholder: 'Ex. pièces justificatives manquantes',
      confirmText: 'Rejeter',
      danger: true,
      required: true,
      multiline: true,
      maxLength: 1000
    }).subscribe(motif => {
      if (motif && motif.trim()) {
        this.action(() => this.structureService.rejeterParCentral(this.facture!.id, motif.trim()), 'Facture rejetée et renvoyée au service régional.');
      }
    });
  }

  payerParCentral() {
    this.confirm.ask({
      title: 'Enregistrer le paiement',
      message: `Confirmer le paiement de la facture ${this.facture!.numero} (${this.periode}) ? Cette étape est définitive.`,
      confirmText: 'Enregistrer le paiement'
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.payerParCentral(this.facture!.id), 'Paiement enregistré.');
    });
  }

  renvoyerRejetCentralAStructure() {
    this.confirm.ask({
      title: 'Renvoyer à la structure',
      message: 'La structure recevra la facture avec le motif du niveau central, pour correction.',
      confirmText: 'Renvoyer'
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.renvoyerRejetCentralAStructure(this.facture!.id), 'Facture renvoyée à la structure.');
    });
  }

  retransmettreAuCentral() {
    this.confirm.ask({
      title: 'Renvoyer au niveau central',
      message: 'Retransmettre cette facture au niveau central pour réexamen, sans la renvoyer à la structure ?',
      confirmText: 'Renvoyer au central'
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.retransmettreAuCentral(this.facture!.id), 'Facture renvoyée au niveau central.');
    });
  }

  /** Admin / SR : remet la facture de structure en brouillon (annule un envoi fait par erreur). */
  restaurerEnBrouillon() {
    this.confirm.ask({
      title: 'Restaurer en brouillon',
      message: 'Cette action annule l\'envoi et remet la facture en brouillon. La structure pourra la modifier et la renvoyer. Continuer ?',
      confirmText: 'Restaurer',
      danger: true
    }).subscribe(ok => {
      if (ok) this.action(() => this.structureService.restaurerEnBrouillon(this.facture!.id), 'Facture restaurée en brouillon.');
    });
  }

  supprimer() {
    const f = this.facture!;
    const statut = f.statut === 'BROUILLON' ? 'en brouillon' : 'à l\'étape « ' + this.libelleStatut + ' »';
    this.confirm.ask({
      title: 'Supprimer la facture',
      message: `Supprimer la facture ${f.numero} de ${f.structureNom} (${this.periode}), ${statut}, `
        + `et ses ${this.visites.length} visite(s) ? La suppression est définitive.`,
      confirmText: 'Supprimer',
      danger: true
    }).subscribe(ok => {
      if (!ok) return;
      this.busy = true;
      this.structureService.deleteFacture(f.id).subscribe({
        next: () => {
          this.busy = false;
          this.snackBar.open('Facture supprimée.', 'Fermer', { duration: 3000 });
          this.retour();
        },
        error: err => { this.busy = false; this.erreur(err); }
      });
    });
  }

  private get libelleStatut(): string {
    return apparenceStatut(this.facture?.statut).libelle;
  }

  /** Appel au serveur qui renvoie la facture à jour ; un seul traitement d'erreur. */
  private action(appel: () => Observable<FactureStructure>, message: string) {
    this.busy = true;
    appel().subscribe({
      next: f => {
        this.busy = false;
        this.appliquer(f);
        this.snackBar.open(message, 'Fermer', { duration: 3000 });
      },
      error: err => { this.busy = false; this.erreur(err); }
    });
  }

  private erreur(err: any) {
    this.snackBar.open(err?.error?.message || err?.message || 'Opération impossible.', 'Fermer',
      { duration: 6000, panelClass: 'error-snackbar' });
  }
}
