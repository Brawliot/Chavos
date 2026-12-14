import { defineMeta } from '../sdk';

export default defineMeta({
  id: 'toques',
  name: 'Toques',
  icon: 'ti-hand-finger',
  color: '#1d9e75',
  description: 'Toca el círculo tantas veces como puedas en 20 segundos.',
  score: { better: 'higher', format: 'points', min: 0, max: 300 },
  maxSeconds: 40,
});
