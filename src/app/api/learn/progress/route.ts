import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { lessons } from '@/lib/lessons';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const rows = await prisma.lessonProgress.findMany({ where: { userId: session.userId }, orderBy: { completedAt: 'asc' } });
  return NextResponse.json({ completed: rows.map(row => ({ lessonId: row.lessonId, completedAt: row.completedAt.toISOString() })) });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({})) as { lessonId?: string; quizAnswer?: number };
  const lesson = lessons.find((item, index) => String(index + 1) === String(body.lessonId) || item.id === body.lessonId);
  if (!lesson) return NextResponse.json({ error: 'lesson_not_found' }, { status: 404 });
  if (body.quizAnswer !== undefined && body.quizAnswer !== lesson.quiz.answer) {
    return NextResponse.json({ error: 'quiz_incorrect' }, { status: 422 });
  }
  const lessonId = lessons.indexOf(lesson) + 1;
  await prisma.lessonProgress.upsert({
    where: { userId_lessonId: { userId: session.userId, lessonId } },
    create: { userId: session.userId, lessonId },
    update: { completedAt: new Date() },
  });
  return NextResponse.json({ ok: true, lessonId, completedAt: new Date().toISOString() });
}
