import type { FiscalPersonType, WithholdingLine } from '@caisse/types';

/**
 * Fichier des certificats de retenue à la source, selon le cahier des charges publié par
 * l'administration pour la plateforme TEJ (septembre 2026, version de schéma 1.0).
 */
export type TejCertificate = {
  reference: string;
  /** AAAA-MM-JJ. */
  day: string;
  operationCode: string;
  rate: number;
  lines: WithholdingLine[];
  beneficiary: {
    name: string;
    taxNumber: string | null;
    nationalId: string | null;
    birthDay: string | null;
    personType: FiscalPersonType;
    address: string;
    activity: string | null;
    email: string;
    phone: string;
  };
};
export type TejFile = {
  taxNumber: string;
  personType: FiscalPersonType;
  year: number;
  month: number;
  act: 0 | 1;
  added: TejCertificate[];
  /** Références des certificats déjà déclarés, à annuler. */
  cancelled: string[];
};

type Node = [name: string, content: string | number | Node[], attributes?: Record<string, string>];

const month2 = (month: number) => String(month).padStart(2, '0');
const frenchDay = (day: string) => day.split('-').reverse().join('/');

export const tejFileName = (file: Pick<TejFile, 'taxNumber' | 'year' | 'month' | 'act'>) =>
  `${file.taxNumber}-${file.year}-${month2(file.month)}-${file.act}.xml`;

export function buildTejXml(file: TejFile): string {
  const root: Node = [
    'DeclarationsRS',
    [
      ['Declarant', identity(file.taxNumber, file.personType)],
      [
        'ReferenceDeclaration',
        [
          ['ActeDepot', file.act],
          ['AnneeDepot', file.year],
          ['MoisDepot', month2(file.month)],
        ],
      ],
      ...(file.added.length > 0
        ? [['AjouterCertificats', file.added.map(certificateNode)] as Node]
        : []),
      ...(file.cancelled.length > 0
        ? [
            [
              'AnnulerCertificats',
              file.cancelled.map(
                (reference): Node => ['Certificat', [['Ref_certif_chez_declarant', reference]]],
              ),
            ] as Node,
          ]
        : []),
    ],
    { VersionSchema: '1.0' },
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n${render(root, '')}\n`;
}

function certificateNode(certificate: TejCertificate): Node {
  const { beneficiary, lines } = certificate;
  const total = (key: 'htMillimes' | 'vatMillimes' | 'ttcMillimes' | 'withheldMillimes') =>
    lines.reduce((sum, line) => sum + line[key], 0);
  return [
    'Certificat',
    [
      [
        'Beneficiaire',
        [
          [
            'IdTaxpayer',
            [
              beneficiary.taxNumber
                ? ['MatriculeFiscal', identity(beneficiary.taxNumber, beneficiary.personType)]
                : [
                    'CIN',
                    [
                      ['TypeIdentifiant', 2],
                      ['Identifiant', beneficiary.nationalId ?? ''],
                      ['DateNaissance', frenchDay(beneficiary.birthDay ?? '')],
                      ['CategorieContribuable', beneficiary.personType],
                    ],
                  ],
            ],
          ],
          ['Resident', 1],
          ['NometprenonOuRaisonsociale', beneficiary.name],
          ['Adresse', beneficiary.address],
          ...(beneficiary.activity ? [['Activite', beneficiary.activity] as Node] : []),
          [
            'InfosContact',
            [
              ['AdresseMail', beneficiary.email],
              ['NumTel', beneficiary.phone],
            ],
          ],
        ],
      ],
      ['DatePayement', frenchDay(certificate.day)],
      ['Ref_certif_chez_declarant', certificate.reference],
      [
        'ListeOperations',
        lines.map(
          (line): Node => [
            'Operation',
            [
              ['AnneeFacturation', line.year],
              ['CNPC', 0],
              ['P_Charge', 0],
              ['MontantHT', line.htMillimes],
              ['TauxRS', certificate.rate],
              ['TauxTVA', line.vatRate],
              ['MontantTVA', line.vatMillimes],
              ['MontantTTC', line.ttcMillimes],
              ['MontantRS', line.withheldMillimes],
              ['MontantNetServi', line.ttcMillimes - line.withheldMillimes],
            ],
            { IdTypeOperation: certificate.operationCode },
          ],
        ),
      ],
      [
        'TotalPayement',
        [
          ['TotalMontantHT', total('htMillimes')],
          ['TotalMontantTVA', total('vatMillimes')],
          ['TotalMontantRS', total('withheldMillimes')],
          ['TotalMontantNetServi', total('ttcMillimes') - total('withheldMillimes')],
        ],
      ],
    ],
  ];
}

const identity = (taxNumber: string, personType: FiscalPersonType): Node[] => [
  ['TypeIdentifiant', 1],
  ['Identifiant', taxNumber],
  ['CategorieContribuable', personType],
];

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};
/** Les caractères de contrôle sont interdits en XML 1.0. */
const escape = (value: string | number) =>
  String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[&<>"]/g, (character) => ENTITIES[character]!);

function render([name, content, attributes = {}]: Node, indent: string): string {
  const head = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${escape(value)}"`)
    .join('');
  const body = Array.isArray(content)
    ? `\n${content.map((child) => render(child, `${indent}  `)).join('\n')}\n${indent}`
    : escape(content);
  return `${indent}<${name}${head}>${body}</${name}>`;
}
