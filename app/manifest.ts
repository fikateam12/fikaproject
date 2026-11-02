import type { MetadataRoute } from "next";

// Installable PWA (no offline mode required by the FIKA spec).
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "FIKA · Amatike ya bisi n'amapaki",
    short_name: "FIKA",
    description: "Gura amatike ya bisi, wishyure na Mobile Money, ohereza amapaki mu Rwanda hose.",
    lang: "rw",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#000000",
    categories: ["travel", "transportation"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
