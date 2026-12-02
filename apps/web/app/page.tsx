import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default async function HomePage() {
  const t = await getTranslations("app");
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center gap-6 p-6">
      <div className="text-center">
        <h1 className="text-4xl font-bold">{t("name")}</h1>
        <p className="mt-2 text-muted-foreground">{t("tagline")}</p>
      </div>
      <Card className="w-full">
        <CardHeader>
          <CardTitle>Sign in</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row">
          <Link href="/login" className="flex-1">
            <Button className="w-full">Owner / Manager Login</Button>
          </Link>
          <Link href="/pin" className="flex-1">
            <Button variant="outline" className="w-full">Staff PIN Login</Button>
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
