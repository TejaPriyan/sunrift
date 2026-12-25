import './styles.css';
import { SunriftEngine } from './game/engine';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
if (canvas) {
  const engine = new SunriftEngine(canvas);
  void engine.boot();
}
