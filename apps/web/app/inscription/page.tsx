import { AuthForm } from "../../components/AuthForm";

export const metadata = { title: "Inscription · MOZART Lecture" };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <AuthForm mode="inscription" next={typeof next === "string" ? next : undefined} />;
}
