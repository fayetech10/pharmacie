import { Component, OnInit, inject, DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, take } from 'rxjs/operators';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { SrGestionService, ControleurSR } from '../services/sr-gestion.service';
import { UserService } from '../../../core/services/user.service';
import { StructureService } from '../../../core/services/structure.service';
import { PharmacieService } from '../../../core/services/pharmacie.service';
import { DistrictService } from '../../../core/services/district.service';
import { AuthService } from '../../../core/services/auth.service';
import { StructureSanitaire, StructureSanitaireRequest, typeEffectifStructure } from '../../../core/models/structure.model';
import { Pharmacie } from '../../../core/models/pharmacie.model';
import { District } from '../../../core/models/referentiel.model';
import { User, Role } from '../../../core/models/user.model';
import { telechargerFichier } from '../../../core/utils/telechargement';

const SANS_DISTRICT = '__sans_district__';

function normaliserTexte(texte: string | null | undefined): string {
  return (texte || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

@Component({
  selector: 'app-parametrage-sr',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatMenuModule, MatTooltipModule, MatSnackBarModule],
  templateUrl: './parametrage-sr.component.html'
})
export class ParametrageSrComponent implements OnInit {
  activeSubTab: 0 | 1 | 2 | 3 = 0; // 0 = Structures, 1 = Pharmacies, 2 = BCSU, 3 = Contrôleurs

  // Données
  structures: StructureSanitaire[] = [];
  pharmacies: Pharmacie[] = [];
  agentsBcsu: User[] = [];
  controleurs: ControleurSR[] = [];
  districts: District[] = [];
  rechercheStructures = '';
  filtreDistrictStructures = '';

  // Modals de création
  afficherModalStructure = false;
  afficherModalPharmacie = false;
  afficherModalBcsu = false;
  afficherModalControleur = false;
  afficherModalAcces = false;
  afficherModalImportPharmacie = false;
  afficherModalModificationStructure = false;
  structureEnModification: StructureSanitaire | null = null;
  enregistrementStructureEnCours = false;
  modificationStructure = {
    nom: '',
    adresse: '',
    telephone: '',
    email: '',
    typeStructure: 'CS',
    structureRattachementId: '',
    districtId: ''
  };

  // Données modal accès
  accesInfo = {
    titre: '',
    identifiant: '',
    motDePasse: '',
    email: '',
    role: ''
  };

  // Formulaires simples
  nouveauControleur = {
    nom: '',
    prenom: '',
    email: '',
    telephone: ''
  };

  nouvelleStructure = {
    nom: '',
    typeStructure: 'CS',
    districtNom: '',
    regionId: '',
    email: '',
    telephone: ''
  };

  nouvellePharmacie = {
    nom: '',
    adresse: '',
    telephone: '',
    email: '',
    regionId: ''
  };

  nouvelAgentBcsu = {
    nom: '',
    prenom: '',
    email: '',
    telephone: '',
    regionId: ''
  };

  loading = false;
  chargementDonnees = false;
  importStructuresEnCours = false;
  modeleStructuresEnCours = false;
  importPharmaciesEnCours = false;
  modelePharmaciesEnCours = false;
  modeleImportPharmacieChoisi = false;
  fichierImportPharmacies: File | null = null;
  resultatImportPharmacies: { importes: number; echecs: number; erreurs: string[] } | null = null;
  exportIdentifiantsEnCours = false;
  resultatImportStructures: { importes: number; echecs: number; erreurs: string[] } | null = null;

  private destroyRef = inject(DestroyRef);

  constructor(
    public srService: SrGestionService,
    private userService: UserService,
    private structureService: StructureService,
    private pharmacieService: PharmacieService,
    private districtService: DistrictService,
    private authService: AuthService,
    private snackBar: MatSnackBar,
    private route: ActivatedRoute,
    private router: Router
  ) {}

  ngOnInit(): void {
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const sub = params.get('sub');
        if (sub !== null && ['0', '1', '2', '3'].includes(sub)) {
          this.activeSubTab = +sub as 0 | 1 | 2 | 3;
        }
      });
    this.chargerTousLesParametres();
  }

  changerSousOnglet(index: 0 | 1 | 2 | 3): void {
    this.activeSubTab = index;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { sub: index },
      queryParamsHandling: 'merge'
    });
  }

  get structuresFiltrees(): StructureSanitaire[] {
    const mots = normaliserTexte(this.rechercheStructures).trim().split(/\s+/).filter(Boolean);
    return this.structures.filter(structure => {
      if (this.filtreDistrictStructures === SANS_DISTRICT) {
        if (structure.districtId) return false;
      } else if (this.filtreDistrictStructures && structure.districtId !== this.filtreDistrictStructures) {
        return false;
      }

      if (!mots.length) return true;
      const nomDistrict = this.districts.find(d => d.id === structure.districtId)?.nom || '';
      const texte = normaliserTexte([
        structure.nom,
        structure.code,
        structure.adresse,
        structure.telephone,
        structure.email,
        nomDistrict
      ].join(' '));
      return mots.every(mot => texte.includes(mot));
    });
  }

  get districtsPourStructures(): District[] {
    const regionId = this.authService.getCurrentUser()?.regionId;
    return this.districts
      .filter(district => !regionId || !district.regionId || district.regionId === regionId)
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  }

  get nombreStructuresSansDistrict(): number {
    return this.structures.filter(structure => !structure.districtId).length;
  }

  get filtresStructuresActifs(): boolean {
    return !!(this.rechercheStructures.trim() || this.filtreDistrictStructures);
  }

  effacerFiltresStructures(): void {
    this.rechercheStructures = '';
    this.filtreDistrictStructures = '';
  }

  chargerTousLesParametres(): void {
    this.chargementDonnees = true;
    let requetesRestantes = 5;
    const terminerChargement = () => {
      requetesRestantes -= 1;
      if (requetesRestantes === 0) this.chargementDonnees = false;
    };

    // 1. Contrôleurs
    this.controleurs = this.srService.getControleurs();
    this.srService.controleursCharges$.pipe(
      filter(charges => charges),
      take(1),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => {
      this.controleurs = this.srService.getControleurs();
      terminerChargement();
    });

    // 2. Districts
    this.districtService.getDistricts().subscribe({
      next: (data) => {
        this.districts = data || [];
        terminerChargement();
      },
      error: () => {
        this.districts = [];
        terminerChargement();
        this.snackBar.open('Impossible de charger les districts depuis le backend.', 'Fermer', { duration: 4000 });
      }
    });

    // 3. Structures
    this.structureService.getStructures().subscribe({
      next: (data) => { this.structures = data || []; terminerChargement(); },
      error: () => {
        this.structures = [];
        terminerChargement();
        this.snackBar.open('Impossible de charger les structures depuis le backend.', 'Fermer', { duration: 4000 });
      }
    });

    // 4. Pharmacies
    this.pharmacieService.getAll().subscribe({
      next: (data) => { this.pharmacies = data || []; terminerChargement(); },
      error: () => {
        this.pharmacies = [];
        terminerChargement();
        this.snackBar.open('Impossible de charger les pharmacies depuis le backend.', 'Fermer', { duration: 4000 });
      }
    });

    // 5. Agents BCSU
    this.userService.getBcsu().subscribe({
      next: (data) => { this.agentsBcsu = data || []; terminerChargement(); },
      error: () => {
        this.agentsBcsu = [];
        terminerChargement();
        this.snackBar.open('Impossible de charger les agents BCSU depuis le backend.', 'Fermer', { duration: 4000 });
      }
    });
  }

  // ===================== CONTRÔLEURS =====================

  creerControleur(): void {
    if (!this.nouveauControleur.nom.trim() || !this.nouveauControleur.prenom.trim()) {
      this.snackBar.open('Le nom et le prénom sont obligatoires', 'OK', { duration: 3000 });
      return;
    }

    this.loading = true;
    this.srService.creerControleur(this.nouveauControleur).subscribe({
      next: (c) => {
        this.loading = false;
        this.controleurs = this.srService.getControleurs();
        this.afficherModalControleur = false;

        this.afficherAcces({
          titre: `Nouveau Contrôleur créé : ${c.prenom} ${c.nom}`,
          identifiant: c.username,
          motDePasse: c.motDePasseTemp || '',
          email: c.email,
          role: 'Contrôleur Service Régional (Thiès)'
        });

        this.nouveauControleur = { nom: '', prenom: '', email: '', telephone: '' };
        this.snackBar.open('Contrôleur créé avec succès !', 'OK', { duration: 3000 });
      },
      error: (err) => {
        this.loading = false;
        this.snackBar.open('Erreur création contrôleur : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  basculerControleur(c: ControleurSR): void {
    this.srService.basculerActivationControleur(c.id);
    this.controleurs = this.srService.getControleurs();
    this.snackBar.open(`Compte de ${c.prenom} ${c.nom} ${!c.actif ? 'activé' : 'désactivé'}.`, 'OK', { duration: 2500 });
  }

  reinitialiserAccesControleur(c: ControleurSR): void {
    this.loading = true;
    this.srService.reinitialiserMotDePasseControleur(c.id).subscribe({
      next: (nouveauMdp) => {
        this.loading = false;
        this.afficherAcces({
          titre: `Identifiants réinitialisés : ${c.prenom} ${c.nom}`,
          identifiant: c.username,
          motDePasse: nouveauMdp,
          email: c.email,
          role: 'Contrôleur Service Régional'
        });
      },
      error: () => {
        this.loading = false;
        this.snackBar.open('Impossible de réinitialiser le mot de passe', 'Fermer', { duration: 3000 });
      }
    });
  }

  // ===================== STRUCTURES =====================

  importerStructures(event: Event): void {
    const input = event.target as HTMLInputElement;
    const fichier = input.files?.[0];
    if (!fichier) return;

    this.importStructuresEnCours = true;
    this.resultatImportStructures = null;
    this.structureService.importPostes(fichier).subscribe({
      next: (resultat) => {
        this.importStructuresEnCours = false;
        this.resultatImportStructures = resultat;
        this.chargerTousLesParametres();
        this.snackBar.open(`${resultat.importes} structure(s) importée(s), ${resultat.echecs} échec(s).`, 'Fermer', { duration: 5000 });
      },
      error: (err) => {
        this.importStructuresEnCours = false;
        this.snackBar.open('Erreur lors de l’import : ' + (err?.error?.message || err.message), 'Fermer', { duration: 6000 });
      }
    });
    input.value = '';
  }

  telechargerModeleStructures(): void {
    this.modeleStructuresEnCours = true;
    this.structureService.downloadModeleImportPostes().subscribe({
      next: (blob) => {
        this.modeleStructuresEnCours = false;
        this.telechargerBlob(blob, 'modele_import_structures_sanitaires.xlsx');
      },
      error: (err) => {
        this.modeleStructuresEnCours = false;
        this.snackBar.open('Erreur lors du téléchargement : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  exporterIdentifiantsStructures(): void {
    const structuresAExporter = this.structuresFiltrees;
    if (!structuresAExporter.length) {
      this.snackBar.open('Aucune structure sanitaire à exporter avec ces filtres.', 'Fermer', { duration: 3000 });
      return;
    }

    const district = this.filtreDistrictStructures && this.filtreDistrictStructures !== SANS_DISTRICT
      ? this.districts.find(d => d.id === this.filtreDistrictStructures)?.nom
      : '';
    const suffixeDistrict = district
      ? district.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
      : '';
    const nomFichier = suffixeDistrict
      ? `identifiants_structures_${suffixeDistrict}.pdf`
      : 'identifiants_structures_sanitaires.pdf';

    this.exportIdentifiantsEnCours = true;
    this.structureService.exportIdentifiantsPdf(structuresAExporter.map(s => s.id)).subscribe({
      next: (blob) => {
        this.exportIdentifiantsEnCours = false;
        this.telechargerBlob(blob, nomFichier);
        this.snackBar.open(`Identifiants exportés pour ${structuresAExporter.length} structure(s).`, 'Fermer', { duration: 3500 });
      },
      error: (err) => {
        this.exportIdentifiantsEnCours = false;
        this.snackBar.open('Erreur lors de l’export : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  fermerResultatImportStructures(): void {
    this.resultatImportStructures = null;
  }

  private telechargerBlob(blob: Blob, nomFichier: string): void {
    telechargerFichier(blob, nomFichier);
  }

  creerStructure(): void {
    if (!this.nouvelleStructure.nom.trim()) {
      this.snackBar.open('Le nom de l\'établissement est obligatoire', 'Fermer', { duration: 3000 });
      return;
    }

    const typeStr = this.nouvelleStructure.typeStructure || 'CS';
    const regionId = this.authService.getCurrentUser()?.regionId;
    if (!regionId || this.districts.length === 0) {
      this.snackBar.open('La région ou les districts ne sont pas disponibles depuis le backend.', 'Fermer', { duration: 4000 });
      return;
    }
    const distNom = this.nouvelleStructure.districtNom || '';
    const districtObj = this.districts.find(d => d.nom === distNom || d.id === distNom || d.code === distNom) || this.districts[0];
    const mdp = 'SENCSU-' + Math.random().toString(36).substring(2, 8).toUpperCase();

    this.loading = true;
    this.structureService.createStructure({
      nom: this.nouvelleStructure.nom.trim(),
      typeStructure: typeStr,
      districtId: districtObj?.id,
      regionId,
      email: this.nouvelleStructure.email ? this.nouvelleStructure.email.trim() : undefined,
      telephone: this.nouvelleStructure.telephone ? this.nouvelleStructure.telephone.trim() : undefined,
      password: mdp
    }).subscribe({
      next: (s) => {
        this.loading = false;
        this.structures = [s, ...this.structures];
        this.afficherModalStructure = false;

        this.afficherAcces({
          titre: `Nouvelle Structure créée : ${s.nom}`,
          identifiant: s.code || s.email || '',
          motDePasse: mdp,
          email: s.email || '',
          role: `Structure (${s.typeStructure || typeStr})`
        });

        this.nouvelleStructure = { nom: '', typeStructure: 'CS', districtNom: this.districts[0]?.nom || '', regionId, email: '', telephone: '' };
        this.snackBar.open('Structure sanitaire créée avec succès !', 'OK', { duration: 3000 });
      },
      error: (err) => {
        this.loading = false;
        this.snackBar.open('Erreur création structure : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  reinitialiserAccesStructure(s: StructureSanitaire): void {
    this.loading = true;
    this.structureService.reinitialiserMotDePasse(s.id).subscribe({
      next: (acces) => {
        this.loading = false;
        this.afficherAcces({
          titre: `Identifiants réinitialisés : ${s.nom}`,
          identifiant: acces.identifiant || s.code || '',
          motDePasse: acces.motDePasseTemporaire,
          email: s.email || '',
          role: `Structure (${s.typeStructure})`
        });
      },
      error: (err) => {
        this.loading = false;
        this.snackBar.open('Erreur réinitialisation : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  basculerStructure(s: StructureSanitaire): void {
    s.actif = !s.actif;
    const etat = s.actif;
    this.structureService.basculerActivation(s.id, etat).subscribe({
      next: () => this.snackBar.open(`Structure ${s.nom} ${etat ? 'activée' : 'désactivée'}.`, 'OK', { duration: 2500 }),
      error: (err) => {
        // Le serveur a refusé : l'interrupteur revient à sa position réelle.
        s.actif = !etat;
        this.snackBar.open('Changement refusé : ' + (err?.error?.message || 'erreur serveur'), 'Fermer', { duration: 5000 });
      }
    });
  }

  estPosteSante(s: StructureSanitaire): boolean {
    return typeEffectifStructure(s) === 'PS';
  }

  get centresRattachementPoste(): StructureSanitaire[] {
    return this.structures.filter(s => typeEffectifStructure(s) !== 'PS' && s.id !== this.structureEnModification?.id);
  }

  get districtsPourModification(): District[] {
    const regionId = this.structureEnModification?.regionId || this.authService.getCurrentUser()?.regionId;
    return this.districts.filter(d => !regionId || !d.regionId || d.regionId === regionId);
  }

  get centreRattachementSelectionne(): StructureSanitaire | undefined {
    return this.centresRattachementPoste.find(s => s.id === this.modificationStructure.structureRattachementId);
  }

  selectionnerCentrePoste(): void {
    const centre = this.centreRattachementSelectionne;
    if (centre?.districtId) this.modificationStructure.districtId = centre.districtId;
  }

  ouvrirModificationStructure(structure: StructureSanitaire): void {
    this.structureEnModification = structure;
    this.modificationStructure = {
      nom: structure.nom || '',
      adresse: structure.adresse || '',
      telephone: structure.telephone || '',
      email: structure.email || '',
      typeStructure: structure.typeStructure || typeEffectifStructure(structure) || 'CS',
      structureRattachementId: structure.structureRattachementId || '',
      districtId: structure.districtId || ''
    };
    this.afficherModalModificationStructure = true;
  }

  fermerModificationStructure(): void {
    if (this.enregistrementStructureEnCours) return;
    this.afficherModalModificationStructure = false;
    this.structureEnModification = null;
  }

  enregistrerModificationStructure(): void {
    const structure = this.structureEnModification;
    const nom = this.modificationStructure.nom.trim();
    if (!structure || !nom) {
      this.snackBar.open('Le nom de l’établissement est obligatoire.', 'Fermer', { duration: 3500 });
      return;
    }

    const typeStr = this.modificationStructure.typeStructure || 'CS';
    let districtId = this.modificationStructure.districtId;
    let structureRattachementId: string | undefined = undefined;

    if (typeStr === 'PS') {
      const centre = this.centresRattachementPoste.find(s => s.id === this.modificationStructure.structureRattachementId);
      if (!centre) {
        this.snackBar.open('Choisissez le centre de santé ou l’hôpital de rattachement du poste.', 'Fermer', { duration: 4500 });
        return;
      }
      structureRattachementId = centre.id;
      districtId = centre.districtId || districtId;
      if (!districtId) {
        this.snackBar.open('Le poste doit être rattaché à un district sanitaire.', 'Fermer', { duration: 4500 });
        return;
      }
    }

    const requete: StructureSanitaireRequest = {
      code: structure.code,
      typeStructure: typeStr,
      nom,
      adresse: this.modificationStructure.adresse.trim() || undefined,
      telephone: this.modificationStructure.telephone.trim() || undefined,
      email: this.modificationStructure.email.trim() || undefined,
      regionId: structure.regionId || this.authService.getCurrentUser()?.regionId || '',
      districtId: districtId || undefined,
      siegeDistrict: structure.siegeDistrict,
      bcsuId: structure.bcsuId,
      structureRattachementId
    };

    this.enregistrementStructureEnCours = true;
    this.structureService.updateStructure(structure.id, requete).subscribe({
      next: (misAJour) => {
        this.structures = this.structures.map(s => s.id === misAJour.id ? misAJour : s);
        this.enregistrementStructureEnCours = false;
        this.afficherModalModificationStructure = false;
        this.structureEnModification = null;
        this.snackBar.open('Structure sanitaire modifiée avec succès.', 'OK', { duration: 3500 });
      },
      error: (err) => {
        this.enregistrementStructureEnCours = false;
        this.snackBar.open('Erreur de modification : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5500 });
      }
    });
  }

  // ===================== PHARMACIES =====================

  ouvrirImportPharmacies(): void {
    this.modeleImportPharmacieChoisi = false;
    this.fichierImportPharmacies = null;
    this.resultatImportPharmacies = null;
    this.afficherModalImportPharmacie = true;
  }

  choisirModeleImportPharmacies(): void {
    this.modeleImportPharmacieChoisi = true;
  }

  telechargerModelePharmacies(): void {
    this.modelePharmaciesEnCours = true;
    this.pharmacieService.downloadTemplate().subscribe({
      next: blob => {
        this.modelePharmaciesEnCours = false;
        this.telechargerBlob(blob, 'modele_import_pharmacies.xlsx');
        this.modeleImportPharmacieChoisi = true;
      },
      error: err => {
        this.modelePharmaciesEnCours = false;
        this.snackBar.open('Impossible de télécharger le modèle : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  selectionnerFichierImportPharmacies(event: Event): void {
    const input = event.target as HTMLInputElement;
    const fichier = input.files?.[0] || null;
    input.value = '';
    if (!fichier) return;
    if (!fichier.name.toLowerCase().endsWith('.xlsx')) {
      this.fichierImportPharmacies = null;
      this.snackBar.open('Choisissez un fichier Excel au format .xlsx.', 'Fermer', { duration: 4000 });
      return;
    }
    this.fichierImportPharmacies = fichier;
    this.resultatImportPharmacies = null;
  }

  importerPharmaciesExcel(): void {
    if (!this.modeleImportPharmacieChoisi) {
      this.snackBar.open('Choisissez d’abord le modèle officiel des pharmacies.', 'Fermer', { duration: 4000 });
      return;
    }
    if (!this.fichierImportPharmacies) {
      this.snackBar.open('Sélectionnez le fichier Excel à importer.', 'Fermer', { duration: 3500 });
      return;
    }

    this.importPharmaciesEnCours = true;
    this.pharmacieService.importPharmacies(this.fichierImportPharmacies).subscribe({
      next: resultat => {
        this.importPharmaciesEnCours = false;
        this.resultatImportPharmacies = resultat;
        this.fichierImportPharmacies = null;
        this.chargerTousLesParametres();
        this.snackBar.open(`${resultat.importes} pharmacie(s) importée(s), ${resultat.echecs} échec(s).`, 'Fermer', { duration: 5000 });
      },
      error: err => {
        this.importPharmaciesEnCours = false;
        this.snackBar.open('Erreur lors de l’import : ' + (err?.error?.message || err.message), 'Fermer', { duration: 6000 });
      }
    });
  }

  fermerModalImportPharmacies(): void {
    if (this.importPharmaciesEnCours) return;
    this.afficherModalImportPharmacie = false;
    this.fichierImportPharmacies = null;
    this.modeleImportPharmacieChoisi = false;
  }

  creerPharmacie(): void {
    if (!this.nouvellePharmacie.nom.trim()) {
      this.snackBar.open('Le nom de la pharmacie est obligatoire', 'Fermer', { duration: 3000 });
      return;
    }

    const regionId = this.authService.getCurrentUser()?.regionId;
    if (!regionId) { this.snackBar.open('La région du compte connecté est introuvable.', 'Fermer', { duration: 4000 }); return; }
    const email = this.nouvellePharmacie.email.trim();

    this.loading = true;
    this.pharmacieService.create({
      nom: this.nouvellePharmacie.nom.trim(),
      adresse: this.nouvellePharmacie.adresse.trim(),
      telephone: this.nouvellePharmacie.telephone.trim(),
      email: email || '',
      regionId
    }).subscribe({
      next: (p) => {
        this.loading = false;
        this.pharmacies = [p, ...this.pharmacies];
        this.afficherModalPharmacie = false;

        this.afficherAcces({
          titre: `Nouvelle Pharmacie enregistrée : ${p.nom}`,
          identifiant: p.identifiantConnexion || p.code,
          motDePasse: p.motDePasseTemporaire || '',
          email: p.email || email,
          role: 'Pharmacien Officine'
        });

        this.nouvellePharmacie = { nom: '', adresse: '', telephone: '', email: '', regionId };
        this.snackBar.open('Pharmacie créée avec succès !', 'OK', { duration: 3000 });
      },
      error: (err) => {
        this.loading = false;
        this.snackBar.open('Erreur création pharmacie : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  reinitialiserAccesPharmacie(p: Pharmacie): void {
    this.loading = true;
    this.pharmacieService.reinitialiserMotDePasse(p.id).subscribe({
      next: (acces) => {
        this.loading = false;
        if (acces.identifiant) {
          p.identifiantConnexion = acces.identifiant;
        }
        this.afficherAcces({
          titre: `Identifiants réinitialisés : ${p.nom}`,
          identifiant: acces.identifiant || p.identifiantConnexion || p.code,
          motDePasse: acces.motDePasseTemporaire,
          email: p.email || '',
          role: 'Pharmacien Officine'
        });
      },
      error: (err) => {
        this.loading = false;
        this.snackBar.open('Erreur réinitialisation : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  basculerPharmacie(p: Pharmacie): void {
    const actif = !p.actif;
    this.pharmacieService.basculerActivation(p.id, actif).subscribe({
      next: () => { p.actif = actif; this.snackBar.open(`Pharmacie ${p.nom} ${actif ? 'activée' : 'désactivée'}.`, 'OK', { duration: 2500 }); },
      error: err => this.snackBar.open('Erreur de mise à jour : ' + (err?.error?.message || err.message), 'Fermer', { duration: 4000 })
    });
  }

  // ===================== BCSU =====================

  creerAgentBcsu(): void {
    if (!this.nouvelAgentBcsu.nom.trim() || !this.nouvelAgentBcsu.prenom.trim()) {
      this.snackBar.open('Le nom et le prénom sont obligatoires', 'Fermer', { duration: 3000 });
      return;
    }

    const regionId = this.authService.getCurrentUser()?.regionId;
    if (!regionId) { this.snackBar.open('La région du compte connecté est introuvable.', 'Fermer', { duration: 4000 }); return; }
    const username = `${this.nouvelAgentBcsu.prenom.toLowerCase().replace(/[^a-z0-9]/g, '')}.${this.nouvelAgentBcsu.nom.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const email = this.nouvelAgentBcsu.email || `${username}@sencsu.sn`;
    const mdp = 'BCSU-' + Math.random().toString(36).substring(2, 8).toUpperCase();

    this.loading = true;
    this.userService.create({
      nom: this.nouvelAgentBcsu.nom.trim(),
      prenom: this.nouvelAgentBcsu.prenom.trim(),
      email,
      username,
      telephone: this.nouvelAgentBcsu.telephone,
      role: Role.BCSU,
      regionId,
      password: mdp
    }).subscribe({
      next: (res) => {
        this.loading = false;
        const u = res?.utilisateur;
        if (!u?.id) { this.loading = false; this.snackBar.open('Le backend n’a pas confirmé la création du compte.', 'Fermer', { duration: 4000 }); return; }
        this.agentsBcsu = [u, ...this.agentsBcsu];
        this.afficherModalBcsu = false;

        this.afficherAcces({
          titre: `Compte Agent BCSU créé : ${u.prenom} ${u.nom}`,
          identifiant: u.username || u.email || '',
          motDePasse: res?.motDePasseTemporaire || '',
          email: u.email || '',
          role: 'Agent de Bureau Régional (BCSU)'
        });

        this.nouvelAgentBcsu = { nom: '', prenom: '', email: '', telephone: '', regionId };
        this.snackBar.open('Agent BCSU créé avec succès !', 'OK', { duration: 3000 });
      },
      error: (err) => {
        this.loading = false;
        this.snackBar.open('Erreur création agent BCSU : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  reinitialiserAccesBcsu(u: User): void {
    if (!u.id) return;
    this.loading = true;
    this.userService.reinitialiserMotDePasse(u.id).subscribe({
      next: (res) => {
        this.loading = false;
        this.afficherAcces({
          titre: `Identifiants réinitialisés : ${u.prenom} ${u.nom}`,
          identifiant: u.username || u.email || '',
          motDePasse: res.motDePasseTemporaire,
          email: u.email || '',
          role: 'Agent BCSU'
        });
      },
      error: (err) => {
        this.loading = false;
        this.snackBar.open('Erreur réinitialisation : ' + (err?.error?.message || err.message), 'Fermer', { duration: 5000 });
      }
    });
  }

  basculerAgentBcsu(u: User): void {
    if (!u.id) return;
    u.actif = !u.actif;
    const etat = u.actif;
    this.userService.basculerActivation(u.id, etat).subscribe({
      next: () => this.snackBar.open(`Agent BCSU ${u.prenom} ${u.nom} ${etat ? 'activé' : 'désactivé'}.`, 'OK', { duration: 2500 }),
      error: (err) => {
        u.actif = !etat;
        this.snackBar.open('Changement refusé : ' + (err?.error?.message || 'erreur serveur'), 'Fermer', { duration: 5000 });
      }
    });
  }

  afficherAcces(info: { titre: string; identifiant: string; motDePasse: string; email: string; role: string }): void {
    this.accesInfo = info;
    this.afficherModalAcces = true;
  }
}
