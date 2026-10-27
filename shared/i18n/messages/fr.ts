import { en, type Messages } from "./en";

// French. Until the full catalog is translated, the interface falls back to English; the SMS texts
// below are translated already (SRS 7.2).
export const fr: Messages = {
  ...en,
  notifications: {
    ...en.notifications,
    otpSms: "Votre code FIKA est {code}. Il expire dans {minutes} minutes. Ne le partagez jamais.",
    ticketSms:
      "[FIKA] Votre billet est confirmé.\nCompagnie : {operator}\nTrajet : {from} -> {to}\nDate : {date} | Heure : {time}\nSiège : {seat} | Plaque : {plate}\nTarif : {fare}\nN° de billet : {ticketCode}\nCode de validation : {validationCode}",
    latePaymentSms:
      "FIKA : votre paiement de {amount} pour la réservation {reference} est arrivé après la fin de la réservation de 60 secondes ; la place a été remise en vente. Il sera remboursé au {phone}.",
  },
};
