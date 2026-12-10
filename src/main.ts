import './styles.css';
import { Game } from './app/game';

const root = document.getElementById('app');
if (!root) throw new Error('缺少 #app 容器');

const game = new Game(root);
game.start();
