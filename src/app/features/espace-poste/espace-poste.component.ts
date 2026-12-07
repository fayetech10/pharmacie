import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ParametresStructureComponent } from '../espace-structure/parametres-structure/parametres-structure.component';
import { FacturationCsuPosteComponent } from './facturation-csu/facturation-csu.component';
import { MesFacturesPosteComponent } from './mes-factures-poste/mes-factures-poste.component';
import { AuthService } from '../../core/services/auth.service';
import { TuileActiviteComponent } from '../../shared/tuile-activite/tuile-activite.component';
import { StructureService } from '../../core/services/structure.service';
import { FactureStructure } from '../../core/models/structure.model';
import { MOIS, estForfaitaire, libelleRegimePoste, telecharger } from './poste-facturation';

const RAPPEL_FACTURE_POSTE_KEY = 'csu_rappel_facture_poste_affiche';
const FACTURES_POSTE_TELECHARGEES_KEY = 'csu_factures_poste_telechargees:';

/**
 * Espace du poste de santé. À l'ouverture, deux choix : Facturation CSU et Paramétrage
 * (la Facturation Hors CSU du cahier des charges, §1, est masquée). La facturation CSU
 * se divise en deux onglets, « Facturation » et « Mes factures ».
 *
 * 0 = Accueil · 1 = CSU / Facturation · 2 = CSU / Mes factures · 4 = Paramétrage
 * (3 = ancien Hors CSU, renvoie à l'accueil) — piloté par la sidebar (?tab=).
 */
@Component({
  selector: 'app-espace-poste',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    MatIconModule,
    MatButtonModule,
    MatSnackBarModule,
    FacturationCsuPosteComponent,
    MesFacturesPosteComponent,
    ParametresStructureComponent,
    TuileActiviteComponent
  ],
  templateUrl: './espace-poste.component.html'
})
export class EspacePosteComponent implements OnInit {
  selectedTab = 0;
  structureNom = '';
  structureRattachementNom = '';
  facturesValideesAtelecharger: FactureStructure[] = [];
  telechargementFactureId: string | null = null;
  readonly moisNoms = MOIS;
  readonly libelleRegime = libelleRegimePoste;

  private destroyRef = inject(DestroyRef);
  private authService = inject(AuthService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private structureService = inject(StructureService);
  private snackBar = inject(MatSnackBar);

  ngOnInit() {
    const user = this.authService.getCurrentUser();
    this.structureNom = user?.structureNom || 'Poste de Santé';
    this.structureRattachementNom = user?.structureRattachementNom || '';
    this.proposerTelechargementFactureValidee();

    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const tab = +(params.get('tab') ?? 0);
        // L'ancien onglet 5 (sous-menu CSU) mène désormais directement à la facturation ;
        // l'onglet 3 (Hors CSU, masqué) renvoie à l'accueil.
        this.selectedTab = tab === 5 ? 1 : [0, 1, 2, 4].includes(tab) ? tab : 0;
      });
  }

  private proposerTelechargementFactureValidee(): void {
    if (!this.authService.isPosteDeSante() || this.authService.estSessionHorsLigne()) return;
    try {
      if (sessionStorage.getItem(RAPPEL_FACTURE_POSTE_KEY)) return;
    } catch { /* le rappel reste utilisable si le stockage du navigateur est bloqué */ }

    this.structureService.getFactures({ fresh: true }).subscribe({
      next: factures => {
        const dejaTelechargees = this.facturesTelechargees();
        this.facturesValideesAtelecharger = (factures || [])
          .filter(f => ['VALIDEE_SR', 'ENVOYEE_NC', 'VALIDEE_NC', 'PAYEE'].includes(f.statut)
            && !dejaTelechargees.has(f.id))
          .sort((a, b) => b.annee - a.annee || b.mois - a.mois);
        if (this.facturesValideesAtelecharger.length) this.marquerRappelAffiche();
      },
      error: () => { /* le rappel n'empêche pas l'accès à l'espace si le serveur est indisponible */ }
    });
  }

  fermerRappel(): void {
    this.facturesValideesAtelecharger = [];
    this.marquerRappelAffiche();
  }

  telechargerFactureValidee(facture: FactureStructure): void {
    if (this.telechargementFactureId) return;
    this.telechargementFactureId = facture.id;
    const enfants = !estForfaitaire(facture.regime);
    const exportPdf = enfants
      ? this.structureService.exportEnfantsPdf(facture.id)
      : this.structureService.exportFacturePdf(facture.id);
    exportPdf.subscribe({
      next: blob => {
        const nom = enfants
          ? `Liste_et_facture_enfants_5ans_${facture.numero}.pdf`
          : `${facture.numero}_facture_${this.moisNoms[facture.mois]}_${facture.annee}.pdf`;
        telecharger(blob, nom);
        this.marquerFactureTelechargee(facture.id);
        this.telechargementFactureId = null;
        this.fermerRappel();
      },
      error: err => {
        this.telechargementFactureId = null;
        this.snackBar.open(err?.error?.message || 'Le téléchargement du PDF a échoué. Réessayez.', 'Fermer',
          { duration: 5000 });
      }
    });
  }

  private marquerRappelAffiche(): void {
    try { sessionStorage.setItem(RAPPEL_FACTURE_POSTE_KEY, '1'); } catch { /* stockage indisponible */ }
  }

  private facturesTelechargees(): Set<string> {
    try {
      const structureId = this.authService.getCurrentUser()?.structureSanitaireId
        || this.authService.getCurrentUser()?.userId
        || 'poste';
      const ids = JSON.parse(localStorage.getItem(FACTURES_POSTE_TELECHARGEES_KEY + structureId) || '[]');
      return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
    } catch { return new Set(); }
  }

  private marquerFactureTelechargee(id: string): void {
    try {
      const structureId = this.authService.getCurrentUser()?.structureSanitaireId
        || this.authService.getCurrentUser()?.userId
        || 'poste';
      const key = FACTURES_POSTE_TELECHARGEES_KEY + structureId;
      const ids = this.facturesTelechargees();
      ids.add(id);
      localStorage.setItem(key, JSON.stringify([...ids]));
    } catch { /* le téléchargement est effectué même si le navigateur bloque le stockage */ }
  }

  changerOnglet(index: number) {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: index },
      replaceUrl: true
    });
  }
}
