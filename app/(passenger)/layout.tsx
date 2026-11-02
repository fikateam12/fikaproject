import { LanguageBar } from "@/components/language-switcher";

export default function PassengerLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-dvh max-w-xl bg-paper sm:border-x sm:border-line">
      <LanguageBar />
      {children}
    </div>
  );
}
