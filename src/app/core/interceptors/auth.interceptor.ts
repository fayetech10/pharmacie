import { HttpInterceptorFn, HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { AuthService } from '../services/auth.service';
import { ReseauService } from '../hors-ligne/reseau.service';
import { ARRIERE_PLAN } from './loading.interceptor';
import { catchError, tap } from 'rxjs/operators';
import { throwError } from 'rxjs';

function estRequetePublique(url: string): boolean {
  return url.includes('/auth/login') || url.includes('/api/health');
}

/**
 * Reconnaît le refus émis par le filtre JWT côté serveur quand le compte utilise encore
 * un mot de passe provisoire. Le message est le seul marqueur disponible : le statut 403
 * sert aussi aux refus de rôle, qu'il ne faut surtout pas traiter par une déconnexion.
 */
function motDePasseProvisoire(error: HttpErrorResponse): boolean {
  const message = error.error?.message;
  return typeof message === 'string' && message.startsWith('Mot de passe provisoire');
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  const reseau = inject(ReseauService);
  const token = authService.getToken();

  // Session absente ou expirée sur une route protégée (hors mode hors-ligne) : on purge
  // le cache et on redirige tout de suite vers la connexion au lieu de laisser le serveur
  // répondre 403 et afficher un faux message « facture introuvable / non disponible ».
  if (!token && !estRequetePublique(req.url) && !authService.estSessionHorsLigne()) {
    authService.expirerSessionEtRediriger('session-expiree');
    return throwError(() => new HttpErrorResponse({
      status: 401,
      statusText: 'Session expirée',
      url: req.url
    }));
  }

  let modifiedReq = req;
  if (token) {
    modifiedReq = req.clone({
      headers: req.headers.set('Authorization', `Bearer ${token}`)
    });
  }

  return next(modifiedReq).pipe(
    // État du réseau tenu à jour par les requêtes elles-mêmes (cf. ReseauService).
    tap(evenement => {
      if (evenement instanceof HttpResponse) {
        reseau.signalerReponse();
        if (token && !req.context.get(ARRIERE_PLAN)) {
          authService.enregistrerActivite();
        }
      }
    }),
    catchError((error: HttpErrorResponse) => {
      if (error.status === 0) {
        reseau.signalerEchec();
        return throwError(() => error);
      }
      reseau.signalerReponse();

      // Session ouverte hors ligne dont le jeton a expiré : le serveur la refuse. On ne
      // déconnecte pas (l'agent perdrait le patient en cours de saisie) : on lui demande de
      // se reconnecter, sur place, et ses saisies partent ensuite.
      if (authService.estSessionHorsLigne()
          && (error.status === 401 || (error.status === 403 && authService.isSessionExpired()))) {
        authService.signalerReconnexionRequise();
        return throwError(() => error);
      }

      // 401 = session invalide → purge du cache + redirection vers la connexion.
      // 403 = refus d'accès : déconnecter si le token est absent/expiré ou provisoire.
      if (error.status === 401 || (error.status === 403 && (!token || authService.isSessionExpired()))) {
        authService.expirerSessionEtRediriger('session-expiree');
      } else if (error.status === 403 && motDePasseProvisoire(error)) {
        authService.expirerSessionEtRediriger('session-expiree');
      }
      return throwError(() => error);
    })
  );
};
