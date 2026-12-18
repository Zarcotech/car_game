import './styles/app.css';

import { boot } from './app/boot.ts';
import { registerOfflineCache } from './platform/storage/offlineCache.ts';

registerOfflineCache();
void boot();
