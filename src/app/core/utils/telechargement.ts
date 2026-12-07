/**
 * Téléchargement d'un fichier reçu du serveur (Excel, PDF, Word…), commun à tout le projet.
 *
 * Remplace le motif recopié dans chaque écran (`createObjectURL` → lien → `click()` →
 * `revokeObjectURL` immédiat). Révoquée aussitôt, l'adresse du fichier peut disparaître avant
 * que le navigateur l'ait lue : téléchargement vide ou en échec sur Safari / iPhone (PWA) et
 * quand deux téléchargements s'enchaînent. Ici le lien est ajouté au document (Firefox ancien
 * l'exige) et l'adresse libérée quelques secondes plus tard.
 */
export function telechargerFichier(blob: Blob, nomFichier: string): void {
  const url = URL.createObjectURL(blob);
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nomFichierSur(nomFichier);
  lien.rel = 'noopener';
  lien.style.display = 'none';
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Nom de fichier accepté par tous les systèmes : sans caractères interdits sous Windows
 * (`\ / : * ? " < > |`), sans retours à la ligne, espaces resserrés. L'extension est gardée.
 */
export function nomFichierSur(nom: string): string {
  const propre = (nom || 'fichier')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return propre || 'fichier';
}
