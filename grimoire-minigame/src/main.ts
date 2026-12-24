import './ui/styles.css';
import { GrimoireWorkshopApp } from './ui/app.ts';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Missing #app container');
}

new GrimoireWorkshopApp(root);
