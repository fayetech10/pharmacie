import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { Observable, interval } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FactureAssigneeResume, SrGestionService } from '../services/sr-gestion.service';
import { AuthService } from '../../../core/services/auth.service';
import { StructureService } from '../../../core/services/structure.service';
import { FactureService } from '../../../core/services/facture.service';
import { Facture } from '../../../core/models/facture.model';
import { FactureStructure } from '../../../core/models/structure.model';

@Component({
  selector: 'app-reception-factures-physiques',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatSnackBarModule],
  templateUrl: './reception-factures-physiques.component.html'
})
export class ReceptionFacturesPhysiquesComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  factures: FactureAssigneeResume[] = [];
  charge = true;
  recherche = '';
  statutPhysique: '' | 'EN_ATTENTE' | 'RECEPTIONNEE' = '';
  filtreType: '' | 'STRUCTURE' | 'PHARMACIE' = '';
  mois: number | '' = '';
  annee: number | '' = '';
  receptionEnCoursId: string | null = null;
  private chargementEnCours = false;
  readonly moisNoms = ['', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

  constructor(
    public auth: AuthService,
    private srService: SrGestionService,
    private structureService: StructureService,
    private factureService: FactureService,
    private snackBar: MatSnackBar
  ) {}

  ngOnInit(): void {
    this.charger();
    interval(30_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.charger(true));
  }

  charger(silencieux = false): void {
    if (this.chargementEnCours) return;
    this.chargementEnCours = true;
    if (!silencieux) this.charge = true;
    this.srService.getToutesFacturesResumes(false, true, true).subscribe({
      next: factures => {
        this.factures = factures;
        this.chargementEnCours = false;
        this.charge = false;
      },
      error: () => {
        this.chargementEnCours = false;
        if (!silencieux && this.factures.length === 0) this.factures = [];
        this.charge = false;
        if (!silencieux) this.snackBar.open('Impossible de charger les factures.', 'Fermer', { duration: 5000 });
      }
    });
  }

  get anneesDisponibles(): number[] {
    return [...new Set(this.factures.map(f => f.annee))].sort((a, b) => b - a);
  }

  get facturesFiltrees(): FactureAssigneeResume[] {
    const terme = this.recherche.trim().toLocaleLowerCase('fr');
    return this.factures.filter(f => {
      if (this.statutPhysique === 'EN_ATTENTE' && f.receptionPhysiqueLe) return false;
      if (this.statutPhysique === 'RECEPTIONNEE' && !f.receptionPhysiqueLe) return false;
      if (this.filtreType && f.typeEtablissement !== this.filtreType) return false;
      if (this.mois !== '' && f.mois !== Number(this.mois)) return false;
      if (this.annee !== '' && f.annee !== Number(this.annee)) return false;
      if (!terme) return true;
      return [f.numero, f.etablissementNom, f.etablissementCode, f.districtNom, f.regime]
        .some(v => (v || '').toLocaleLowerCase('fr').includes(terme));
    }).sort((a, b) => (b.annee - a.annee) || (b.mois - a.mois) || a.etablissementNom.localeCompare(b.etablissementNom, 'fr'));
  }

  get nbEnAttente(): number { return this.factures.filter(f => !f.receptionPhysiqueLe).length; }
  get nbReceptionnees(): number { return this.factures.length - this.nbEnAttente; }

  confirmerReception(f: FactureAssigneeResume, event: Event): void {
    event.stopPropagation();
    if (!this.auth.isControleur() || f.receptionPhysiqueLe || this.receptionEnCoursId) return;
    this.receptionEnCoursId = f.id;
    const action: Observable<Facture | FactureStructure> = f.typeEtablissement === 'PHARMACIE'
      ? this.factureService.marquerReceptionPhysique(f.id)
      : this.structureService.marquerReceptionPhysique(f.id);
    action.subscribe({
      next: facture => {
        f.receptionPhysiqueLe = facture.receptionPhysiqueLe;
        f.receptionPhysiqueParId = facture.receptionPhysiqueParId;
        f.receptionPhysiqueParNom = facture.receptionPhysiqueParNom;
        this.receptionEnCoursId = null;
        this.snackBar.open(`Réception de la facture ${f.numero} enregistrée.`, 'Fermer', { duration: 3500 });
      },
      error: err => {
        this.receptionEnCoursId = null;
        this.snackBar.open(err?.error?.message || 'La réception de cette facture n’a pas pu être enregistrée.', 'Fermer', { duration: 5000 });
      }
    });
  }

  libelleType(f: FactureAssigneeResume): string {
    if (f.typeEtablissement === 'PHARMACIE') return 'Pharmacie';
    switch ((f.typeStructure || '').toUpperCase()) {
      case 'PS': return 'Poste de santé';
      case 'CS': return 'Centre de santé';
      case 'EPS': return 'Hôpital / EPS';
      default: return 'Structure sanitaire';
    }
  }

  libelleStatutNumerique(statut: string): string {
    const libelles: Record<string, string> = {
      A_TRAITER: 'Transmise · à traiter', EN_COURS_SR: 'Transmise · en contrôle',
      VALIDEE_SR: 'Transmise · validée SR', REJETEE_SR: 'Transmise · rejetée SR',
      ENVOYEE_NC: 'Transmise au central', VALIDEE_NC: 'Validée au central',
      REJETEE_NC: 'Rejetée au central', PAYEE: 'Payée', ENVOYEE: 'Transmise'
    };
    return libelles[statut] || statut;
  }

  formatDate(date?: string): string {
    if (!date) return '';
    const valeur = new Date(date);
    return Number.isNaN(valeur.getTime()) ? date : valeur.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  }

  formatMontant(montant: number): string {
    return `${(montant || 0).toLocaleString('fr-FR')} F`;
  }
}
