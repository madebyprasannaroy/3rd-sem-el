"use client";
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="mx-auto max-w-xl space-y-4 p-8"><h1 className="text-2xl font-bold">Unable to load this workspace</h1><p>Your saved records remain available. Check the connection and retry.</p><button onClick={reset} className="rounded-xl bg-emerald-600 px-5 py-3 font-semibold text-white">Retry workspace</button><a className="ml-4 underline" href="/dashboard">Back to dashboard</a></main>;
}
