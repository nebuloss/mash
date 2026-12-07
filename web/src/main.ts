// mash: follow crush sessions and talk to them from any device.
import './style.css';
import { MashApp } from './app';

const start = (): void => void new MashApp().start();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
