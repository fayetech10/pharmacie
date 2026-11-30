const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août',
  'septembre', 'octobre', 'novembre', 'décembre'];

/** Premier jour du mois suivant le mois facturé (mois de 1 à 12). */
function premierJourMoisSuivant(mois: number, annee: number): Date {
  return new Date(annee, mois, 1);
}

/**
 * Une facture mensuelle ne s'envoie qu'une fois le mois écoulé : le bouton « Envoyer » n'apparaît
 * qu'à partir du 1er du mois suivant le mois facturé (donc toujours pour un mois écoulé — renvoi
 * d'une facture rejetée compris). Période inconnue : rien n'est bloqué.
 */
export function finDuMoisAtteinte(mois?: number | null, annee?: number | null, aujourdHui = new Date()): boolean {
  if (!mois || !annee) return true;
  const jour = new Date(aujourdHui.getFullYear(), aujourdHui.getMonth(), aujourdHui.getDate());
  return jour >= premierJourMoisSuivant(mois, annee);
}

/** « Envoi possible à partir du 1er décembre » — à la place du bouton tant que le mois court. */
export function libelleEnvoiPossible(mois?: number | null, annee?: number | null): string {
  if (!mois || !annee) return '';
  const debut = premierJourMoisSuivant(mois, annee);
  return `Envoi possible à partir du 1er ${MOIS[debut.getMonth()]}`;
}
