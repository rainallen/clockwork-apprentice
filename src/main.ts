import './styles.css';
import { Game } from './app/game';
import { createRunFlow } from './app/runFlow';

const root = document.getElementById('app');
if (!root) throw new Error('缺少 #app 容器');

// M3：跑图在外层，战斗是其中一场；RunFlow 提供队伍与胜负回调，Game 只管打。
const flow = createRunFlow(root);
const game = new Game(root, flow.gameOptions());
game.start();
flow.attach(game);
flow.start();
