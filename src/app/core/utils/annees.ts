/**
 * Années proposées dans les filtres, calculées à partir de l'année en cours : une liste
 * figée (« [2026, 2025, 2024] ») ne contient plus l'année courante dès le 1er janvier.
 *
 * @param depuis   première année proposée
 * @param ordre    'desc' (la plus récente d'abord) ou 'asc'
 * @param enAvance nombre d'années futures ajoutées après l'année en cours
 */
export function anneesDisponibles(depuis = 2023, ordre: 'asc' | 'desc' = 'desc', enAvance = 0): number[] {
  const fin = new Date().getFullYear() + enAvance;
  const annees: number[] = [];
  for (let a = Math.min(depuis, fin); a <= fin; a++) annees.push(a);
  return ordre === 'desc' ? annees.reverse() : annees;
}
