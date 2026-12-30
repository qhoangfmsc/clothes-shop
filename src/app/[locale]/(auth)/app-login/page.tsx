import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import AppLoginContent from "./AppLoginContent";
import { withBrand } from "@/src/i18n/metadata";
import type { AppLocale } from "@/src/i18n/routing";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: AppLocale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "auth.login.app.meta" });
  return {
    title: withBrand(t("title")),
    description: t("description"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default function AppLoginPage() {
  return (
    <Suspense>
      <AppLoginContent />
    </Suspense>
  );
}
