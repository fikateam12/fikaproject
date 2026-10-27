import { en, type Messages } from "./en";

// Kinyarwanda. Until the full catalog is translated, the interface falls back to English; the SMS
// texts below are translated already because feature-phone passengers read them (SRS 5.2, 7.2).
// They need checking by a native speaker before launch.
export const rw: Messages = {
  ...en,
  notifications: {
    ...en.notifications,
    otpSms: "Kode yawe ya FIKA ni {code}. Izarangira mu minota {minutes}. Ntuzayihe undi muntu.",
    ticketSms:
      "[FIKA] Yego! Ticket Yabonetse.\nKompanyi: {operator}\nUrugendo: {from} -> {to}\nItariki: {date} | Isaha: {time}\nIntebe: {seat} | Pulake: {plate}\nIgiciro: {fare}\nNimero y'itike: {ticketCode}\nKode yo kwemeza: {validationCode}",
    latePaymentSms:
      "FIKA: Ubwishyu bwawe bwa {amount} bwa {reference} bwageze nyuma y'amasegonda 60 intebe yari ikubikiwe, intebe isubizwa ku isoko. Amafaranga azasubizwa kuri {phone}.",
  },
};
