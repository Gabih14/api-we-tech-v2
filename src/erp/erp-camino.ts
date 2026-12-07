export const ERP_CAMINOS = ['NG', 'WG'] as const;

export type ErpCamino = (typeof ERP_CAMINOS)[number];
