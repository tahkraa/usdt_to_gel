import {createApp} from 'vue';
import App from './App.vue';
import Admin from './Admin.vue';
import './style.css';
createApp(location.port==='3001'?Admin:App).mount('#app');
