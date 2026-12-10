import { redirect } from 'next/navigation';

/** `/videos` is retired: My Rees. */
export default function VideosPage() {
  redirect('/rees');
}
