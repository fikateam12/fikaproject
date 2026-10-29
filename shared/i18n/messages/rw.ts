import { en, type Messages } from "./en";

// Kinyarwanda. Until the full catalog is translated, the interface falls back to English; the SMS
// texts below are translated already because feature-phone passengers read them (SRS 5.2, 7.2).
// They need checking by a native speaker before launch.
export const rw: Messages = {
  ...en,
  notifications: {
    ...en.notifications,
    parcelShare:
      "Ipaki ya FIKA {code} ({company})\n{from} -> {to}\nUyakira: {receiver}\nKode yo kuyifata: {pickupCode}\nErekana iyi kode na nimero yawe ya telefoni ku biro bya {to}.\nInyemezabwishyu: {url}",
    otpSms: "Kode yawe ya FIKA ni {code}. Izarangira mu minota {minutes}. Ntuzayihe undi muntu.",
    ticketSms:
      "[FIKA] Yego! Ticket Yabonetse.\nKompanyi: {operator}\nUrugendo: {from} -> {to}\nItariki: {date} | Isaha: {time}\nIntebe: {seat} | Pulake: {plate}\nIgiciro: {fare}\nNimero y'itike: {ticketCode}\nKode yo kwemeza: {validationCode}",
    agentWelcomeSms:
      "Murakaza neza kuri FIKA, {name}! Umukozi wa FIKA {agentCode} yagufunguriye konti. Gura amatike ya bisi kuri {url} (iyandikishe ukoresheje iyi nimero kugira ngo uhitemo ijambo ry'ibanga) cyangwa ubaze umukozi wa FIKA.",
    latePaymentSms:
      "FIKA: Ubwishyu bwawe bwa {amount} bwa {reference} bwageze nyuma y'amasegonda 60 intebe yari ikubikiwe, intebe isubizwa ku isoko. Amafaranga azasubizwa kuri {phone}.",
  },
  ussd: {
    ...en.ussd,
    menu: "FIKA Ahabanza\n1. Gukata Itike",
    origin: "Aho Uva:",
    destination: "Aho Ujya:",
    trips: "Bisi ziboneka (Hitamo urugendo):",
    tomorrow: "Ejo",
    confirm:
      "Emeza itike:\nUrugendo: {from} -> {to}\nIsaha: {time} | Intebe: izahita itangwa\nYose hamwe: {total}\n1. Emeza wishyure (MoMo)\n2. Hagarika",
    pushSent:
      "Ubutumwa bwa MoMo bwoherejwe kuri telefoni yawe. Shyiramo PIN wemeze itike. Uraza kubona SMS y'itike vuba.",
    cancelled: "Itike yahagaritswe. Murakoze gukoresha FIKA.",
    back: "0. Subira inyuma",
    more: "98. Ibindi",
    invalid: "Wahisemo nabi.",
    noTrips: "Nta bisi zirimo kugurishwa ubu. Ongera ugerageze nyuma.",
    noTripsRoute: "Nta bisi kuri uru rugendo uyu munsi cyangwa ejo.",
    tripFull: "Iyo bisi yuzuye. Hitamo indi.",
    tripGone: "Iyo bisi ntikigurishwa.",
    notMobileMoney:
      "Iyi nimero ntishobora kwishyura na Mobile Money. Hamagara ukoresheje nimero ya MTN cyangwa Airtel.",
    tooMany: "Mwagerageje inshuro nyinshi. Ongera ugerageze nyuma y'umunota umwe.",
    unavailable: "FIKA ntiboneka ubu. Ongera ugerageze nyuma.",
  },
};
