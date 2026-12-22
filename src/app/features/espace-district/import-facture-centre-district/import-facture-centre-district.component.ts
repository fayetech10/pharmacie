import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { StructureSanitaire, ResultatImportFactures } from '../../../core/models/structure.model';
import { StructureService } from '../../../core/services/structure.service';
import { ConfirmService } from '../../../core/services/confirm.service';
import { telechargerFichier } from '../../../core/utils/telechargement';
import { MOIS } from '../../espace-poste/poste-facturation';

@Component({
  selector: 'app-import-facture-centre-district',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatSnackBarModule],
  templateUrl: './import-facture-centre-district.component.html'
})
export class ImportFactureCentreDistrictComponent implements OnInit {
  readonly mois = MOIS;
  readonly moisDisponibles = Array.from({ length: 12 }, (_, i) => i + 1);
  readonly annees = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i);
  centres: StructureSanitaire[] = [];
  centreId = '';
  moisChoisi: number;
  anneeChoisie: number;
  fichier: File | null = null;
  apercu: ResultatImportFactures | null = null;
  resultat: ResultatImportFactures | null = null;
  chargement = true;
  occupe = false;

  constructor(
    private service: StructureService,
    private confirm: ConfirmService,
    private snack: MatSnackBar,
    private route: ActivatedRoute,
    private router: Router
  ) {
    const precedent = new Date();
    precedent.setDate(1);
    precedent.setMonth(precedent.getMonth() - 1);
    this.moisChoisi = precedent.getMonth() + 1;
    this.anneeChoisie = precedent.getFullYear();
  }

  ngOnInit() {
    this.service.centresImportDistrict().subscribe({
      next: centres => {
        this.centres = [...centres].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
        this.chargement = false;
      },
      error: e => { this.chargement = false; this.erreur(e); }
    });
  }

  get centreNom(): string { return this.centres.find(c => c.id === this.centreId)?.nom || ''; }

  changerChoix() {
    this.fichier = null;
    this.apercu = null;
    this.resultat = null;
  }

  telechargerModele() {
    if (!this.centreId) return;
    this.service.modeleImportDistrict(this.centreId, this.moisChoisi, this.anneeChoisie).subscribe({
      next: fichier => telechargerFichier(fichier, `modele_0_5_ans_${this.anneeChoisie}-${String(this.moisChoisi).padStart(2, '0')}.xlsx`),
      error: e => this.erreur(e)
    });
  }

  choisirFichier(event: Event) {
    const input = event.target as HTMLInputElement;
    this.fichier = input.files?.[0] || null;
    input.value = '';
    this.apercu = null;
    this.resultat = null;
    if (!this.fichier || !this.centreId) return;
    this.occupe = true;
    this.service.importerFactureDistrict(this.centreId, this.moisChoisi, this.anneeChoisie, this.fichier, true)
      .subscribe({
        next: r => { this.occupe = false; this.apercu = r; },
        error: e => { this.occupe = false; this.erreur(e); }
      });
  }

  confirmer() {
    if (!this.fichier || !this.apercu || this.apercu.erreurs.length || !this.apercu.factures.length || this.occupe) return;
    const facture = this.apercu.factures[0];
    this.confirm.ask({
      title: 'Importer la facture 0–5 ans ?',
      message: `La facture de ${this.centreNom} pour ${this.mois[this.moisChoisi]} ${this.anneeChoisie} `
        + `(${facture.patients} visite(s)) sera enregistrée pour contrôle par le district.`,
      confirmText: 'Importer', cancelText: 'Annuler'
    }).subscribe(ok => {
      if (!ok || !this.fichier) return;
      this.occupe = true;
      this.service.importerFactureDistrict(this.centreId, this.moisChoisi, this.anneeChoisie, this.fichier, false)
        .subscribe({
          next: r => {
            this.occupe = false;
            if (r.erreurs.length || !r.facturesCreees) { this.apercu = r; return; }
            this.apercu = null;
            this.resultat = r;
            this.fichier = null;
            this.snack.open('Facture importée.', 'Fermer', { duration: 4000 });
          },
          error: e => { this.occupe = false; this.erreur(e); }
        });
    });
  }

  voirDansConsolidation() {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: 0, mois: this.moisChoisi, annee: this.anneeChoisie },
      replaceUrl: true
    });
  }

  private erreur(e: any) {
    this.snack.open('Erreur : ' + (e?.error?.message || e?.message || 'inconnue'), 'Fermer', { duration: 6000 });
  }
}
