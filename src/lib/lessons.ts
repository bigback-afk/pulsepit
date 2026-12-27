import data from './lessons-data.json';

export type Lesson = {
  id: string;
  title: string;
  body: string;
  minutes: number;
  level: string;
  full: string;
  points: string[];
  quiz: { q: string; options: string[]; answer: number };
};

export const lessons = data as Lesson[];
