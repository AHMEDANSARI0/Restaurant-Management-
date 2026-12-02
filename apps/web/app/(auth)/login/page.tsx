import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { authErrorKey } from "@/lib/auth-errors";
import { loginAction } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const t = await getTranslations("auth");
  const locale = await getLocale();
  const params = await searchParams;

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <div className="mb-3 flex justify-end">
        <LanguageSwitcher current={locale} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("login")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={loginAction} className="flex flex-col gap-4">
            {params.error && (
              <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
                {t(authErrorKey(params.error) ?? "invalidCredentials")}
              </p>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="email">{t("email")}</Label>
              <Input id="email" name="email" type="email" required autoComplete="email" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">{t("password")}</Label>
              <Input id="password" name="password" type="password" required autoComplete="current-password" />
            </div>
            <Button type="submit">{t("login")}</Button>
          </form>
          <p className="mt-4 text-center text-sm text-muted-foreground">
            <Link href="/pin" className="underline">{t("pinLogin")}</Link>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
