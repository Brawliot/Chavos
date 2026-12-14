import { defineMeta } from '../sdk';

export default defineMeta({
  id: 'reflejos',
  name: 'Reflejos',
  icon: 'ti-bolt',
  color: '#d85a30',
  description: 'Toca en cuanto la pantalla se ponga verde. 5 rondas: cuenta tu tiempo medio.',
  score: { better: 'lower', format: 'time', min: 80, max: 2000 },
  maxSeconds: 120,
});
