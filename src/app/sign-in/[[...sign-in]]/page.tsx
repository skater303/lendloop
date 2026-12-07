import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f7f4] p-6">
      <SignIn />
    </main>
  );
}
