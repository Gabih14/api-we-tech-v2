import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Unico destino WG autorizado para reservas de laboratorio (WG PRUEBA). */
export const DESTINO_WG_LAB = 'https://192.168.10.50:8443';

const huella = (v: string) => v.replace(/[^a-fA-F0-9]/g, '').toUpperCase();

/**
 * Con reservas de prueba activas, el arranque exige: WG_API_URL exactamente el
 * destino autorizado, WG_CA_CERT legible y siendo una CA, y WG_CA_SHA256 igual a
 * la huella de ese archivo. Cualquier diferencia impide arrancar.
 */
export function exigirDestinoWgLab(config: Record<string, unknown>): void {
  const texto = (k: string) =>
    typeof config[k] === 'string' ? config[k].trim() : '';
  const fallo = (motivo: string) =>
    new Error(`Reservas WG de laboratorio: ${motivo}`);

  let url: URL;
  try {
    url = new URL(texto('WG_API_URL'));
  } catch {
    throw fallo(`WG_API_URL debe ser ${DESTINO_WG_LAB}`);
  }
  const ruta = url.pathname.replace(/\/+$/, '');
  if (
    url.origin !== DESTINO_WG_LAB ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (ruta !== '' && ruta !== '/api/servicio')
  )
    throw fallo(`WG_API_URL debe ser ${DESTINO_WG_LAB}`);

  const esperada = huella(texto('WG_CA_SHA256'));
  if (esperada.length !== 64)
    throw fallo(
      'WG_CA_SHA256 (huella SHA-256 de la CA confirmada) es obligatoria',
    );
  let ca: X509Certificate;
  try {
    ca = new X509Certificate(readFileSync(texto('WG_CA_CERT')));
  } catch {
    throw fallo('WG_CA_CERT no es un certificado legible');
  }
  if (!ca.ca || huella(ca.fingerprint256) !== esperada)
    throw fallo('WG_CA_CERT no coincide con WG_CA_SHA256');
}
