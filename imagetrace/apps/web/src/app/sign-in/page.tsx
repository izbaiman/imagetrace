import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { getCurrentUser } from "@/server/session";

export default async function SignInPage() {
  if (await getCurrentUser()) redirect("/");
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-24">
      <AuthForm mode="sign-in" />
    </main>
  );
}
