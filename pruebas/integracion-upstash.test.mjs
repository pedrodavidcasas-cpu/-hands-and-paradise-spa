// Integración con Upstash simulado (mismos comandos Redis que en producción, con concurrencia real).
import { suite } from './suite.mjs';
suite({ almacen: 'upstash' });
