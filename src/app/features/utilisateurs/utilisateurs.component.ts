import { Component, HostListener, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { UserService } from '../../core/services/user.service';
import { RegionService, Region } from '../../core/services/region.service';
import { PharmacieService } from '../../core/services/pharmacie.service';
import { StructureService } from '../../core/services/structure.service';
import { Pharmacie } from '../../core/models/pharmacie.model';
import { StructureSanitaire, typeEffectifStructure } from '../../core/models/structure.model';
import { User, Role } from '../../core/models/user.model';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTableModule } from '@angular/material/table';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatMenuModule } from '@angular/material/menu';
import { ConfirmService } from '../../core/services/confirm.service';
import { AuthService } from '../../core/services/auth.service';

import { PaginationComponent } from '../../shared/pagination/pagination.component';
import { PaginerPipe } from '../../shared/pagination/paginer.pipe';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';

/** Comparaison sans accents ni casse, pour la recherche. */
const normaliser = (s: string | null | undefined) =>
  (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

@Component({
  selector: 'app-utilisateurs',
  standalone: true,
  imports: [PaginationComponent, PaginerPipe, 
    CommonModule,
    ReactiveFormsModule,
    MatCardModule,
    MatButtonModule,
    MatIconModule,
    MatTableModule,
    MatInputModule,
    MatSelectModule,
    MatMenuModule,
    MatSnackBarModule, PageHeaderComponent, FormsModule],
  templateUrl: './utilisateurs.component.html'
})
export class UtilisateursComponent implements OnInit {
  users: User[] = [];
  regions: Region[] = [];
  pharmacies: Pharmacie[] = [];
  structures: StructureSanitaire[] = [];
  
  showModal = false;
  isEditMode = false;
  editingUserId: string | null = null;
  userForm!: FormGroup;

  constructor(
    private userService: UserService,
    private regionService: RegionService,
    private pharmacieService: PharmacieService,
    private structureService: StructureService,
    public authService: AuthService,
    private fb: FormBuilder,
    private snackBar: MatSnackBar,
    private confirm: ConfirmService
  ) {
    this.initForm();
  }

  ngOnInit() {
    this.loadUsers();
    this.loadMetadata();
  }

  /** Échap ferme la fenêtre de saisie (hors envoi en cours). */
  @HostListener('document:keydown.escape')
  onEscape() {
    if (this.showModal && !this.enregistrement) this.closeModal();
  }

  /**
   * Rôles proposés à la création. Les comptes de district, de poste et de centre de santé
   * se créent depuis leurs écrans (Districts, Structures sanitaires : bouton « Accès »), qui
   * renseignent le rattachement que ce formulaire ne connaît pas. En modification, le rôle
   * actuel du compte reste proposé pour ne pas le changer à son insu.
   */
  get rolesList(): string[] {
    if (this.authService.isServiceRegional()) {
      return [Role.BCSU];
    }
    const roles: string[] = [...UtilisateursComponent.ROLES_CREABLES];
    const actuel = this.userForm?.get('role')?.value;
    if (this.isEditMode && actuel && !roles.includes(actuel)) roles.push(actuel);
    return roles;
  }

  private static readonly ROLES_CREABLES: Role[] = [
    Role.ADMIN, Role.SERVICE_CENTRAL, Role.SERVICE_REGIONAL, Role.CONTROLEUR,
    Role.BCSU, Role.PHARMACIEN, Role.STRUCTURE_SANITAIRE
  ];

  // ----- Recherche et filtres -----

  recherche = '';
  filtreRole = '';
  /** '' = tous, 'actif', 'inactif'. */
  filtreStatut = '';

  /** Rôles réellement présents dans la liste, avec leur effectif (puces de filtre). */
  get rolesPresents(): { role: string; nombre: number }[] {
    const compte = new Map<string, number>();
    for (const u of this.users) compte.set(u.role, (compte.get(u.role) || 0) + 1);
    return [...compte.entries()]
      .map(([role, nombre]) => ({ role, nombre }))
      .sort((a, b) => this.getRoleLabel(a.role).localeCompare(this.getRoleLabel(b.role)));
  }

  get usersFiltres(): User[] {
    const q = normaliser(this.recherche.trim());
    return this.users.filter(u => {
      if (this.filtreRole && u.role !== this.filtreRole) return false;
      if (this.filtreStatut === 'actif' && u.actif === false) return false;
      if (this.filtreStatut === 'inactif' && u.actif !== false) return false;
      if (!q) return true;
      return [u.prenom, u.nom, u.username, u.email, u.telephone, this.getRattachementNom(u), this.getRegionNom(u.regionId)]
        .some(v => normaliser(v).includes(q));
    });
  }

  get filtresActifs(): boolean {
    return !!(this.recherche.trim() || this.filtreRole || this.filtreStatut);
  }

  reinitialiserFiltres() {
    this.recherche = '';
    this.filtreRole = '';
    this.filtreStatut = '';
  }

  /** Initiales de l'avatar ; un compte sans nom (service régional) prend celles de son identifiant. */
  initiales(u: User): string {
    const i = `${(u.prenom || '').trim().charAt(0)}${(u.nom || '').trim().charAt(0)}`;
    return (i || (u.username || u.email || '?').charAt(0)).toUpperCase();
  }

  /** Nom affiché ; à défaut (comptes de service régional ou de structure), l'identifiant. */
  nomAffiche(u: User): string {
    return `${u.prenom || ''} ${u.nom || ''}`.trim() || u.username || u.email || '—';
  }

  get isRegional(): boolean {
    return this.authService.isServiceRegional();
  }

  initForm() {
    const defaultRole = this.isRegional ? Role.BCSU : Role.PHARMACIEN;
    // Ni email ni mot de passe : l'identifiant (prénom.nom) et un mot de passe temporaire
    // sont générés côté serveur et renvoyés à la création.
    this.userForm = this.fb.group({
      nom: ['', Validators.required],
      prenom: ['', Validators.required],
      telephone: [''],
      role: [defaultRole, Validators.required],
      regionId: [''],
      pharmacieId: [''],
      structureSanitaireId: ['']
    });
  }

  /** Premier chargement de la liste (squelette) ; les rechargements gardent la liste affichée. */
  chargement = true;
  erreurChargement = false;
  /** Création / modification en cours : empêche le double envoi. */
  enregistrement = false;

  loadUsers() {
    this.erreurChargement = false;
    this.userService.getAll().subscribe({
      next: (data) => {
        this.users = data || [];
        this.chargement = false;
      },
      error: () => {
        this.chargement = false;
        this.erreurChargement = true;
        this.showMsg('Erreur lors du chargement des utilisateurs');
      }
    });
  }

  // ----- Synthèse -----
  get sumUsers(): number { return this.users.length; }
  get sumActifs(): number { return this.users.filter(u => u.actif !== false).length; }
  get sumInactifs(): number { return this.users.filter(u => u.actif === false).length; }

  /** Index id → nom, reconstruits au chargement (la liste les lit à chaque ligne). */
  private nomsRegions = new Map<string, string>();
  private nomsPharmacies = new Map<string, string>();
  private nomsStructures = new Map<string, string>();

  loadMetadata() {
    // Une liste indisponible laisse « - » dans la colonne au lieu de bloquer l'écran.
    this.regionService.getAll().subscribe({
      next: data => { this.regions = data || []; this.nomsRegions = new Map(this.regions.map(r => [r.id, r.nom])); },
      error: () => {}
    });
    this.pharmacieService.getAll().subscribe({
      next: data => { this.pharmacies = data || []; this.nomsPharmacies = new Map(this.pharmacies.map(p => [p.id, p.nom])); },
      error: () => {}
    });
    this.structureService.getStructures().subscribe({
      next: data => { this.structures = data || []; this.nomsStructures = new Map(this.structures.map(s => [s.id, s.nom])); },
      error: () => {}
    });
  }

  /** Pharmacies de la région choisie dans le formulaire (toutes tant qu'aucune n'est choisie). */
  get pharmaciesDeLaRegion(): Pharmacie[] {
    const regionId = this.userForm.get('regionId')?.value;
    const liste = regionId ? this.pharmacies.filter(p => p.regionId === regionId) : this.pharmacies;
    return [...liste].sort((a, b) => a.nom.localeCompare(b.nom));
  }

  /** Changer de région efface une pharmacie qui n'en fait pas partie. */
  onRegionChange() {
    const ctrl = this.userForm.get('pharmacieId');
    const pharmacieId = ctrl?.value;
    if (pharmacieId && !this.pharmaciesDeLaRegion.some(p => p.id === pharmacieId)) ctrl?.setValue('');
  }

  /**
   * Structures pouvant accueillir un agent BCSU : centres de santé (CS) et hôpitaux (EPS).
   * Les postes de santé (PS) sont exclus — un bureau CSU siège en CS/EPS, jamais en poste.
   * typeEffectifStructure gère aussi les structures sans type explicite (déduit du code).
   */
  get structuresRattachement(): StructureSanitaire[] {
    return this.structures.filter(s => typeEffectifStructure(s) !== 'PS');
  }

  getRoleLabel(role: string): string {
    switch (role) {
      case 'ADMIN': return 'Administrateur';
      case 'SERVICE_CENTRAL': return 'Service Central';
      case 'SERVICE_REGIONAL': return 'Service Régional';
      case 'CONTROLEUR': return 'Contrôleur';
      case 'PHARMACIEN': return 'Pharmacien';
      case 'BCSU': return 'Agent BCSU';
      case 'DISTRICT': return 'District';
      case 'POSTE_SANTE': return 'Poste de santé';
      case 'CENTRE_SANTE': return 'Centre de santé';
      case 'STRUCTURE_SANITAIRE': return 'Structure Sanitaire';
      default: return role;
    }
  }

  /** Couleurs du badge de rôle (portées en classes Tailwind — le JIT scanne aussi les .ts). */
  roleBadgeClass(role: string): string {
    switch (role) {
      case 'ADMIN': return 'bg-red-50 text-red-700';
      case 'SERVICE_CENTRAL': return 'bg-blue-50 text-blue-700';
      case 'SERVICE_REGIONAL': return 'bg-amber-50 text-amber-800';
      case 'CONTROLEUR': return 'bg-orange-50 text-orange-700';
      case 'PHARMACIEN': return 'bg-primary-100 text-primary-hover';
      case 'BCSU': return 'bg-accent-light text-accent';
      case 'DISTRICT': return 'bg-indigo-50 text-indigo-700';
      case 'POSTE_SANTE': return 'bg-teal-50 text-teal-700';
      case 'CENTRE_SANTE': return 'bg-cyan-50 text-cyan-800';
      case 'STRUCTURE_SANITAIRE': return 'bg-violet-50 text-violet-700';
      default: return 'bg-border-light text-text-secondary';
    }
  }

  getRegionNom(regionId?: string): string {
    return (regionId && this.nomsRegions.get(regionId)) || '-';
  }

  getPharmacieNom(pharmacieId?: string): string {
    return (pharmacieId && this.nomsPharmacies.get(pharmacieId)) || '-';
  }

  getStructureNom(structureId?: string): string {
    return (structureId && this.nomsStructures.get(structureId)) || '-';
  }

  getRattachementNom(user: User): string {
    if (user.role === Role.PHARMACIEN && user.pharmacieId) {
      return this.getPharmacieNom(user.pharmacieId);
    }
    // Agents BCSU et comptes de point de soins (poste, centre, structure générique).
    if (user.structureSanitaireId) {
      return this.getStructureNom(user.structureSanitaireId);
    }
    return '-';
  }

  onRoleChange(role: string) {
    const regionCtrl = this.userForm.get('regionId');
    const pharmacieCtrl = this.userForm.get('pharmacieId');
    const structureCtrl = this.userForm.get('structureSanitaireId');

    const nomCtrl = this.userForm.get('nom');
    const prenomCtrl = this.userForm.get('prenom');

    // Réinitialise les validateurs conditionnels avant de les réappliquer.
    if (role !== 'BCSU') {
      structureCtrl?.clearValidators();
      structureCtrl?.setValue('');
    }
    nomCtrl?.setValidators([Validators.required]);
    prenomCtrl?.setValidators([Validators.required]);

    if (role === 'SERVICE_REGIONAL' || role === 'BCSU' || role === 'CONTROLEUR') {
      // L'agent BCSU est rattaché à une région : indispensable pour que le
      // Service Régional visualise ses lettres de garantie et bons de commande.
      if (this.isRegional) {
        regionCtrl?.clearValidators();
        regionCtrl?.setValue(this.authService.getCurrentUser()?.regionId || '');
      } else {
        regionCtrl?.setValidators([Validators.required]);
      }
      if (role === 'SERVICE_REGIONAL') {
        nomCtrl?.clearValidators();
        nomCtrl?.setValue('');
        prenomCtrl?.clearValidators();
        prenomCtrl?.setValue('');
        structureCtrl?.clearValidators();
        structureCtrl?.setValue('');
      }
      // Pour BCSU : le champ structure reste disponible (optionnel)
      pharmacieCtrl?.clearValidators();
      pharmacieCtrl?.setValue('');
    } else if (role === 'PHARMACIEN') {
      regionCtrl?.setValidators([Validators.required]);
      pharmacieCtrl?.setValidators([Validators.required]);
    } else if (role === 'STRUCTURE_SANITAIRE') {
      regionCtrl?.clearValidators();
      regionCtrl?.setValue('');
      pharmacieCtrl?.clearValidators();
      pharmacieCtrl?.setValue('');
      structureCtrl?.setValidators([Validators.required]);
    } else {
      regionCtrl?.clearValidators();
      regionCtrl?.setValue('');
      pharmacieCtrl?.clearValidators();
      pharmacieCtrl?.setValue('');
    }
    regionCtrl?.updateValueAndValidity();
    pharmacieCtrl?.updateValueAndValidity();
    structureCtrl?.updateValueAndValidity();
    nomCtrl?.updateValueAndValidity();
    prenomCtrl?.updateValueAndValidity();
  }

  openAddModal() {
    const defaultRole = this.isRegional ? Role.BCSU : Role.PHARMACIEN;
    this.isEditMode = false;
    this.editingUserId = null;
    this.userForm.reset({ role: defaultRole });
    this.onRoleChange(defaultRole);
    this.showModal = true;
  }

  openEditModal(user: User) {
    this.isEditMode = true;
    this.editingUserId = user.id || null;
    this.userForm.patchValue({
      nom: user.nom,
      prenom: user.prenom,
      telephone: user.telephone || '',
      role: user.role,
      regionId: user.regionId || '',
      pharmacieId: user.pharmacieId || '',
      structureSanitaireId: user.structureSanitaireId || ''
    });
    this.onRoleChange(user.role);
    // onRoleChange vide le champ structure (réinitialisation des validateurs) :
    // on repose la valeur de l'utilisateur édité après coup.
    this.userForm.get('structureSanitaireId')?.setValue(user.structureSanitaireId || '');
    this.showModal = true;
  }

  closeModal() {
    this.showModal = false;
  }

  /** Champ invalide et déjà touché : message d'erreur sous le champ. */
  invalide(nom: string): boolean {
    const c = this.userForm.get(nom);
    return !!c && c.invalid && (c.touched || c.dirty);
  }

  onSubmit() {
    if (this.enregistrement) return;
    if (this.userForm.invalid) {
      this.userForm.markAllAsTouched();
      return;
    }

    const val = { ...this.userForm.value };
    // Espaces superflus : l'identifiant de connexion (prénom.nom) en est dérivé.
    ['nom', 'prenom', 'telephone'].forEach(k => { if (typeof val[k] === 'string') val[k] = val[k].trim(); });
    if (this.isRegional) {
      val.role = Role.BCSU;
      val.regionId = this.authService.getCurrentUser()?.regionId || '';
      val.pharmacieId = '';
      // We do NOT clear structureSanitaireId because a BCSU can be attached to a structure
    }

    this.enregistrement = true;
    if (this.isEditMode && this.editingUserId) {
      this.userService.update(this.editingUserId, val).subscribe({
        next: () => {
          this.enregistrement = false;
          this.showMsg('Utilisateur modifié avec succès');
          this.loadUsers();
          this.closeModal();
        },
        error: (err) => {
          this.enregistrement = false;
          this.showMsg('Erreur lors de la modification : ' + (err.error?.message || err.message));
        }
      });
    } else {
      this.userService.create(val).subscribe({
        next: (res) => {
          this.enregistrement = false;
          // Les accès (identifiant + mot de passe temporaire) ne sont montrés QU'ICI :
          // l'administrateur doit les communiquer à l'utilisateur avant de fermer.
          const u = res?.utilisateur;
          const identifiant = u?.username || u?.email || '';
          const motDePasse = res?.motDePasseTemporaire || '';
          this.confirm.afficherAcces('Compte créé', identifiant, motDePasse).subscribe();
          this.loadUsers();
          this.closeModal();
        },
        error: (err) => {
          this.enregistrement = false;
          this.showMsg('Erreur lors de la création : ' + (err.error?.message || err.message));
        }
      });
    }
  }

  deleteUser(user: User) {
    if (!user.id || this.estMoi(user)) return;
    const id = user.id;
    this.confirm.ask({
      title: 'Supprimer l\'utilisateur',
      message: `Supprimer définitivement le compte de ${this.nomCompte(user)} ? Cette action est irréversible — pour seulement bloquer l'accès, désactivez plutôt le compte.`,
      confirmText: 'Supprimer',
      danger: true
    }).subscribe(ok => {
      if (!ok) return;
      this.actionEnCours = id;
      this.userService.delete(id).subscribe({
        next: () => {
          this.actionEnCours = null;
          this.users = this.users.filter(u => u.id !== id);
          this.showMsg('Utilisateur supprimé');
        },
        error: (err) => {
          this.actionEnCours = null;
          this.showMsg('Suppression impossible : ' + (err.error?.message || err.message || 'erreur inconnue'));
        }
      });
    });
  }

  // ----- Compte : activation et mot de passe -----

  /** Compte dont une action est en cours (ses boutons sont désactivés). */
  actionEnCours: string | null = null;

  /** Son propre compte ne se désactive ni ne se réinitialise depuis cette liste. */
  estMoi(u: User): boolean {
    return !!u.id && u.id === this.authService.getCurrentUser()?.userId;
  }

  private nomCompte(u: User): string {
    return `${u.prenom || ''} ${u.nom || ''}`.trim() || u.username || u.email;
  }

  basculerActivation(u: User) {
    if (!u.id) return;
    const id = u.id;
    const desactiver = !!u.actif;
    this.confirm.ask({
      title: desactiver ? 'Désactiver le compte' : 'Réactiver le compte',
      message: desactiver
        ? `${this.nomCompte(u)} ne pourra plus se connecter. Le compte est conservé et pourra être réactivé.`
        : `${this.nomCompte(u)} pourra de nouveau se connecter.`,
      confirmText: desactiver ? 'Désactiver' : 'Réactiver',
      danger: desactiver
    }).subscribe(ok => {
      if (!ok) return;
      this.actionEnCours = id;
      this.userService.basculerActivation(id, !desactiver).subscribe({
        next: maj => {
          this.actionEnCours = null;
          u.actif = maj.actif;
          this.showMsg(maj.actif ? 'Compte réactivé' : 'Compte désactivé');
        },
        error: err => {
          this.actionEnCours = null;
          this.showMsg('Erreur : ' + (err.error?.message || err.message));
        }
      });
    });
  }

  reinitialiserMotDePasse(u: User) {
    if (!u.id) return;
    const id = u.id;
    this.confirm.ask({
      title: 'Réinitialiser le mot de passe',
      message: `Le mot de passe de ${this.nomCompte(u)} va être remis à « password123 » (à changer à la connexion). L'ancien ne permettra plus de se connecter.`,
      confirmText: 'Réinitialiser'
    }).subscribe(ok => {
      if (!ok) return;
      this.actionEnCours = id;
      this.userService.reinitialiserMotDePasse(id).subscribe({
        next: res => {
          this.actionEnCours = null;
          this.confirm.afficherAcces('Mot de passe réinitialisé', u.username || u.email, res.motDePasseTemporaire).subscribe();
        },
        error: err => {
          this.actionEnCours = null;
          this.showMsg('Erreur : ' + (err.error?.message || err.message));
        }
      });
    });
  }

  private showMsg(msg: string) {
    this.snackBar.open(msg, 'Fermer', { duration: 3000 });
  }
}
