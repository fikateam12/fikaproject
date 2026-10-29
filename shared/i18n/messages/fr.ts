import { en, type Messages } from "./en";

// French. Until the full catalog is translated, the interface falls back to English; the SMS texts
// below are translated already (SRS 7.2).
export const fr: Messages = {
  ...en,
  notifications: {
    ...en.notifications,
    parcelShare:
      "Colis FIKA {code} ({company})\n{from} -> {to}\nPour : {receiver}\nCode de retrait : {pickupCode}\nPrésentez ce code et votre numéro de téléphone au guichet de {to}.\nReçu : {url}",
    otpSms: "Votre code FIKA est {code}. Il expire dans {minutes} minutes. Ne le partagez jamais.",
    ticketSms:
      "[FIKA] Votre billet est confirmé.\nCompagnie : {operator}\nTrajet : {from} -> {to}\nDate : {date} | Heure : {time}\nSiège : {seat} | Plaque : {plate}\nTarif : {fare}\nN° de billet : {ticketCode}\nCode de validation : {validationCode}",
    agentWelcomeSms:
      "Bienvenue sur FIKA, {name} ! L'agent FIKA {agentCode} a ouvert votre compte. Achetez vos billets de bus sur {url} (inscrivez-vous avec ce numéro pour choisir un mot de passe) ou demandez à un agent.",
    latePaymentSms:
      "FIKA : votre paiement de {amount} pour la réservation {reference} est arrivé après la fin de la réservation de 60 secondes ; la place a été remise en vente. Il sera remboursé au {phone}.",
  },
  ussd: {
    ...en.ussd,
    menu: "FIKA Menu principal\n1. Acheter un billet de bus",
    origin: "Lieu de départ :",
    destination: "Destination :",
    trips: "Bus disponibles (choisissez) :",
    tomorrow: "Dem.",
    confirm:
      "Confirmer la réservation :\nTrajet : {from} -> {to}\nHeure : {time} | Siège : attribué auto.\nTotal : {total}\n1. Confirmer et payer (MoMo)\n2. Annuler",
    pushSent:
      "Demande MoMo envoyée sur votre téléphone. Entrez votre code PIN pour confirmer. Le reçu suivra par SMS.",
    cancelled: "Réservation annulée. Merci d'utiliser FIKA.",
    back: "0. Retour",
    more: "98. Suite",
    invalid: "Choix invalide.",
    noTrips: "Aucun bus en vente pour le moment. Réessayez plus tard.",
    noTripsRoute: "Aucun bus sur ce trajet aujourd'hui ni demain.",
    tripFull: "Ce bus est complet. Choisissez-en un autre.",
    tripGone: "Ce bus n'est plus en vente.",
    notMobileMoney: "Ce numéro ne peut pas payer par Mobile Money. Appelez depuis un numéro MTN ou Airtel.",
    tooMany: "Trop de tentatives. Réessayez dans une minute.",
    unavailable: "FIKA est indisponible pour le moment. Réessayez plus tard.",
  },
};
