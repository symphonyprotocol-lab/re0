import { redirect } from 'next/navigation';

/** `/rees/[id]/video` is retired with videos: the Ree's settings, which check who owns it. */
export default async function ReeVideoPage({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/rees/${(await params).id}/settings`);
}
