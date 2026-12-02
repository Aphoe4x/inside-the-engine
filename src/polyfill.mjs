// The engine was written for Node; give it a Buffer before it runs.
import { Buffer } from 'buffer';

if (!globalThis.Buffer) globalThis.Buffer = Buffer;
