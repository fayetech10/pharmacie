import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import { TuileActiviteComponent } from '../../shared/tuile-activite/tuile-activite.component';
import { TEINTES, Teinte } from '../../shared/teintes';
import { RegionService, Region } from '../../core/services/region.service';
import { DistrictService } from '../../core/services/district.service';
import { PharmacieService } from '../../core/services/pharmacie.service';
import { StructureService } from '../../core/services/structure.service';
import { UserService } from '../../core/services/user.service';
import { AuthService } from '../../core/services/auth.service';
import { StructureSanitaire, typeEffectifStructure } from '../../core/models/structure.model';
import { District } from '../../core/models/referentiel.model';
import { Pharmacie } from '../../core/models/pharmacie.model';
import { User } from '../../core/models/user.model';

/** Résultat d'une source : `null` = la requête a échoué (affiché « — », sans bloquer le reste). */
type Charge<T> = T[] | null;

/** Point d'attention : une incohérence du paramétrage, avec l'écran qui la corrige. */
interface PointAttention {
  icone: string;
  teinte: 'amber' | 'rose' | 'slate';
  nombre: number;
  libelle: string;
  detail: string;
  lien: string;
}

/** Ligne de la répartition par région. */
interface LigneRegion {
  region: Region;
  districts: number;
  structures: number;
  pharmacies: number;
  /** Largeur relative de la barre (0-100), par rapport à la région la mieux dotée. */
  part: number;
}

interface Activite {
  icone: string;
  titre: string;
  description: string;
  teinte: Teinte;
  lien: string;
}

interface GroupeActivites {
  titre: string;
  activites: Activite[];
}

/**
 * Accueil de l'administrateur : chiffres clés du réseau, incohérences de paramétrage à
 * corriger, répartition par région et accès aux écrans d'administration.
 *
 * Chaque source est chargée indépendamment : une API indisponible n'affiche « — » que sur
 * son propre indicateur au lieu de laisser toute la page en chargement.
 */
@Component({
  selector: 'app-espace-admin',
  standalone: true,
  imports: [CommonModule, RouterModule, MatIconModule, TuileActiviteComponent],
  templateUrl: './espace-admin.component.html',
  styleUrls: ['./espace-admin.component.css']
})
export class EspaceAdminComponent implements OnInit {
  readonly teintes = TEINTES;

  private regionService = inject(RegionService);
  private districtService = inject(DistrictService);
  private pharmacieService = inject(PharmacieService);
  private structureService = inject(StructureService);
  private userService = inject(UserService);
  private authService = inject(AuthService);
  private router = inject(Router);

  chargement = true;
  /** Au moins une source n'a pas répondu. */
  erreurPartielle = false;

  regions: Charge<Region> = [];
  districts: Charge<District> = [];
  pharmacies: Charge<Pharmacie> = [];
  structures: Charge<StructureSanitaire> = [];
  utilisateurs: Charge<User> = [];

  pointsAttention: PointAttention[] = [];
  repartition: LigneRegion[] = [];

  get indicateurs() {
    return [
      { icone: 'local_hospital', libelle: 'Structures sanitaires', valeur: this.valeur(this.structures), teinte: 'teal' as Teinte, lien: '/dashboard/structures-sanitaires' },
      { icone: 'local_pharmacy', libelle: 'Pharmacies partenaires', valeur: this.valeur(this.pharmacies), teinte: 'purple' as Teinte, lien: '/dashboard/pharmacies' },
      { icone: 'account_tree', libelle: 'Districts sanitaires', valeur: this.valeur(this.districts), teinte: 'indigo' as Teinte, lien: '/dashboard/districts' },
      { icone: 'manage_accounts', libelle: 'Comptes actifs', valeur: this.valeurUtilisateurs, teinte: 'blue' as Teinte, lien: '/dashboard/utilisateurs' }
    ];
  }

  trackParIndicateur = (_: number, i: { lien: string }) => i.lien;

  readonly groupes: GroupeActivites[] = [
    {
      titre: 'Réseau de santé',
      activites: [
        { icone: 'local_hospital', titre: 'Structures sanitaires', description: 'EPS, centres et postes de santé', teinte: 'teal', lien: '/dashboard/structures-sanitaires' },
        { icone: 'account_tree', titre: 'Districts sanitaires', description: 'Maille de consolidation', teinte: 'indigo', lien: '/dashboard/districts' },
        { icone: 'local_pharmacy', titre: 'Pharmacies', description: 'Officines partenaires', teinte: 'purple', lien: '/dashboard/pharmacies' }
      ]
    },
    {
      titre: 'Référentiels',
      activites: [
        { icone: 'price_change', titre: 'Prestations', description: 'Actes et tarification nationale', teinte: 'emerald', lien: '/dashboard/referentiel' },
        { icone: 'medical_services', titre: 'Prestations postes', description: 'Catalogue par défaut des postes', teinte: 'primary', lien: '/dashboard/prestations-postes' },
        { icone: 'medication', titre: 'Médicaments', description: 'Liste agréée CSU', teinte: 'rose', lien: '/dashboard/medicaments' }
      ]
    },
    {
      titre: 'Comptes et suivi',
      activites: [
        { icone: 'manage_accounts', titre: 'Utilisateurs', description: 'Comptes, rôles et accès', teinte: 'blue', lien: '/dashboard/utilisateurs' },
        { icone: 'map', titre: 'Factures par région', description: 'Montants et factures, région par région', teinte: 'amber', lien: '/dashboard/regions' },
        { icone: 'fingerprint', titre: 'Pointages', description: 'Présence des agents BCSU', teinte: 'slate', lien: '/dashboard/pointages' }
      ]
    }
  ];

  ngOnInit() {
    this.chargerStatistiques();
  }

  get prenom(): string {
    return this.authService.getCurrentUser()?.prenom || '';
  }

  get salutation(): string {
    return new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir';
  }

  get aujourdhui(): Date {
    return new Date();
  }

  chargerStatistiques() {
    this.chargement = true;
    forkJoin({
      regions: this.source(this.regionService.getAll()),
      districts: this.source(this.districtService.getDistricts()),
      pharmacies: this.source(this.pharmacieService.getAll()),
      structures: this.source(this.structureService.getStructures()),
      utilisateurs: this.source(this.userService.getAll())
    }).subscribe(res => {
      this.regions = res.regions;
      this.districts = res.districts;
      this.pharmacies = res.pharmacies;
      this.structures = res.structures;
      this.utilisateurs = res.utilisateurs;
      this.erreurPartielle = Object.values(res).some(v => v === null);
      this.calculerPointsAttention();
      this.calculerRepartition();
      this.chargement = false;
    });
  }

  /** Une requête qui échoue rend `null` au lieu d'interrompre le forkJoin. */
  private source<T>(requete: Observable<T[]>): Observable<Charge<T>> {
    return requete.pipe(
      map(liste => liste || []),
      catchError(() => of(null))
    );
  }

  // ───────────────────────────── Indicateurs ─────────────────────────────

  /** Valeur affichée d'un indicateur : « … » en chargement, « — » si la source a échoué. */
  valeur(liste: Charge<unknown>): string | number {
    if (this.chargement) return '…';
    return liste === null ? '—' : liste.length;
  }

  /** Comptes actifs (les comptes désactivés sont signalés dans les points d'attention). */
  get valeurUtilisateurs(): string | number {
    if (this.chargement) return '…';
    return this.utilisateurs === null ? '—' : this.utilisateurs.filter(u => u.actif !== false).length;
  }

  /** Ventilation des structures par type, ex. « 3 EPS · 12 CS · 48 PS ». */
  get ventilationStructures(): string {
    const liste = this.structures || [];
    if (!liste.length) return '';
    const compte = { EPS: 0, CS: 0, PS: 0 } as Record<string, number>;
    for (const s of liste) {
      const type = typeEffectifStructure(s);
      compte[type] = (compte[type] || 0) + 1;
    }
    return `${compte['EPS']} EPS · ${compte['CS']} CS · ${compte['PS']} PS`;
  }

  // ───────────────────────────── Points d'attention ─────────────────────────────

  private calculerPointsAttention() {
    const points: PointAttention[] = [];
    const structures = this.structures || [];
    const actives = structures.filter(s => s.actif !== false);

    const sansDistrict = actives.filter(s => !s.districtId).length;
    if (this.structures && sansDistrict) {
      points.push({
        icone: 'location_off', teinte: 'amber', nombre: sansDistrict,
        libelle: sansDistrict > 1 ? 'structures sans district' : 'structure sans district',
        detail: 'Exclues de la consolidation district tant qu\'elles ne sont pas rattachées.',
        lien: '/dashboard/structures-sanitaires'
      });
    }

    const postesOrphelins = actives
      .filter(s => typeEffectifStructure(s) === 'PS' && !s.structureRattachementId).length;
    if (this.structures && postesOrphelins) {
      points.push({
        icone: 'link_off', teinte: 'amber', nombre: postesOrphelins,
        libelle: postesOrphelins > 1 ? 'postes sans centre de rattachement' : 'poste sans centre de rattachement',
        detail: 'Le centre qui polarise le poste n\'est pas renseigné.',
        lien: '/dashboard/structures-sanitaires'
      });
    }

    if (this.districts) {
      const districtsAvecStructure = new Set(structures.map(s => s.districtId).filter(Boolean));
      const districtsVides = this.districts.filter(d => !districtsAvecStructure.has(d.id)).length;
      if (this.structures && districtsVides) {
        points.push({
          icone: 'account_tree', teinte: 'slate', nombre: districtsVides,
          libelle: districtsVides > 1 ? 'districts sans structure' : 'district sans structure',
          detail: 'Aucune structure sanitaire ne leur est encore rattachée.',
          lien: '/dashboard/districts'
        });
      }
    }

    if (this.utilisateurs) {
      const inactifs = this.utilisateurs.filter(u => u.actif === false).length;
      if (inactifs) {
        points.push({
          icone: 'person_off', teinte: 'rose', nombre: inactifs,
          libelle: inactifs > 1 ? 'comptes désactivés' : 'compte désactivé',
          detail: 'Ces utilisateurs ne peuvent plus se connecter.',
          lien: '/dashboard/utilisateurs'
        });
      }
    }

    if (this.pharmacies) {
      const inactives = this.pharmacies.filter(p => p.actif === false).length;
      if (inactives) {
        points.push({
          icone: 'storefront', teinte: 'slate', nombre: inactives,
          libelle: inactives > 1 ? 'pharmacies désactivées' : 'pharmacie désactivée',
          detail: 'Elles ne peuvent plus facturer.',
          lien: '/dashboard/pharmacies'
        });
      }
    }

    this.pointsAttention = points;
  }

  // ───────────────────────────── Répartition par région ─────────────────────────────

  private calculerRepartition() {
    const regions = this.regions || [];
    const compter = <T>(liste: Charge<T>, cle: (x: T) => string | undefined) => {
      const m = new Map<string, number>();
      for (const x of liste || []) {
        const id = cle(x);
        if (id) m.set(id, (m.get(id) || 0) + 1);
      }
      return m;
    };
    const parDistrict = compter(this.districts, d => d.regionId);
    const parStructure = compter(this.structures, s => s.regionId);
    const parPharmacie = compter(this.pharmacies, p => p.regionId);

    const lignes = regions.map(region => ({
      region,
      districts: parDistrict.get(region.id) || 0,
      structures: parStructure.get(region.id) || 0,
      pharmacies: parPharmacie.get(region.id) || 0,
      part: 0
    }));
    const max = Math.max(1, ...lignes.map(l => l.structures + l.pharmacies));
    for (const l of lignes) l.part = Math.round(((l.structures + l.pharmacies) / max) * 100);
    lignes.sort((a, b) => (b.structures + b.pharmacies) - (a.structures + a.pharmacies)
      || a.region.nom.localeCompare(b.region.nom));
    this.repartition = lignes;
  }

  ouvrir(lien: string) {
    this.router.navigateByUrl(lien);
  }

  trackParLien = (_: number, a: Activite) => a.lien;
  trackParRegion = (_: number, l: LigneRegion) => l.region.id;
}
