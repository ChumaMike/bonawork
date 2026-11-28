import { redirect } from "next/navigation";

/** The long landing page is the home page again; old /about links land there. */
export default function AboutPage() {
  redirect("/");
}
