import './styles/main.css';
import { CornerLabApp } from './ui/appController';

const root = document.getElementById('app');
if (!root) {
  throw new Error('CornerLab root element #app not found');
}

const app = new CornerLabApp(root);
app.mount();
