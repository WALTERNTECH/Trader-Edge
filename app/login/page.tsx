import { AuthForm } from "@/components/Auth";
export const metadata = { title: "Sign in · EdgePilot" };
export default function Login() {
  return <AuthForm mode="login" />;
}
