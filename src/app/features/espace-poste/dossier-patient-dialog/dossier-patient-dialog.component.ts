import { Component, Inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { DocumentComplementaire, DossierPatient, FactureStructure } from '../../../core/models/structure.model';
import { libelleRegimePoste } from '../poste-facturation';
import { DossierPatientContenuComponent } from './dossier-patient-contenu.component';

export interface DossierPatientDialogData {
  facture: FactureStructure;
  dossier: DossierPatient;
  /** Pièces déjà rattachées au patient par l'écran appelant (lettre de garantie, ticket…). */
  documents?: DocumentComplementaire[];
  /** Feuille de soins du patient (circuit BCSU), imprimable depuis le dossier. */
  feuilleSoins?: { id: string; numero: string };
}

/**
 * « Dossier patient » en modale avec les pièces du dossier.
 */
@Component({
  selector: 'app-dossier-patient-dialog',
  standalone: true,
  imports: [CommonModule, MatDialogModule, MatIconModule, DossierPatientContenuComponent],
  template: `
    <div class="flex items-start justify-between gap-3 px-5 pt-5">
      <div class="flex items-start gap-3 min-w-0">
        <div class="min-w-0">
          <h2 class="m-0 text-[17px] font-bold text-text-primary truncate">Dossier patient</h2>
          <p class="m-0 mt-0.5 text-[13px] text-text-secondary truncate">
            {{ data.dossier.prenom }} {{ data.dossier.nom }} · {{ libelleRegime(data.facture.regime) }}
            <ng-container *ngIf="data.dossier.lettreGarantieNumero"> · lettre {{ data.dossier.lettreGarantieNumero }}</ng-container>
          </p>
          <p *ngIf="data.dossier.matricule" class="m-0 mt-0.5 text-[12.5px] text-text-muted font-mono truncate">
            {{ data.dossier.matricule }}
          </p>
        </div>
      </div>
      <button type="button" mat-dialog-close aria-label="Fermer"
              class="w-9 h-9 shrink-0 inline-flex items-center justify-center rounded-lg text-text-secondary hover:bg-field">
        <mat-icon>close</mat-icon>
      </button>
    </div>

    <mat-dialog-content class="!px-5 !pb-5">
      <div class="mt-3">
        <app-dossier-patient-contenu [facture]="data.facture" [dossier]="data.dossier"
                                     [documents]="data.documents" [feuilleSoins]="data.feuilleSoins"></app-dossier-patient-contenu>
      </div>
    </mat-dialog-content>
  `
})
export class DossierPatientDialogComponent {
  readonly libelleRegime = libelleRegimePoste;
  constructor(@Inject(MAT_DIALOG_DATA) public data: DossierPatientDialogData) {}
}
