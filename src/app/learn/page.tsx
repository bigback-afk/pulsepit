import { requireUser } from '@/lib/server-guards';
import { lessons } from '@/lib/lessons';
import LessonClient from './lesson-client';
import ChallengePanel from './challenge-panel';

export const metadata = { title: 'Learn — Pulsepit' };

export default async function LearnPage() {
  await requireUser();
  return <section className="auth-card wide"><h2>Pulsepit Learn</h2><p className="fine">An introductory tutorial path adapted from the original Pulsepit release. Lessons are educational material, not financial advice or a guarantee of trading results.</p><LessonClient lessons={lessons} /><ChallengePanel/></section>;
}
