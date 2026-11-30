import { withoutHiddenItems } from '../../src/lib/menuTemplate';

const click = () => {};

describe('withoutHiddenItems', () => {
  it('drops the items marked invisible at every level', () => {
    const template = [
      {
        label: 'Services',
        submenu: [
          { label: 'Next service', accelerator: 'Ctrl+Tab', visible: false },
          { label: 'Next service', accelerator: 'Ctrl+Alt+Right', click },
          { label: 'Previous service', visible: false },
          { label: 'Previous service', visible: true },
          { type: 'separator' },
          {
            label: 'More',
            submenu: [{ label: 'Hidden', visible: false }, { label: 'Shown' }],
          },
        ],
      },
      { label: 'Hidden menu', visible: false, submenu: [{ label: 'x' }] },
    ];

    const result = withoutHiddenItems(template);

    expect(result).toHaveLength(1);
    const services = result[0].submenu as any[];
    expect(services.map(item => item.label)).toStrictEqual([
      'Next service',
      'Previous service',
      undefined,
      'More',
    ]);
    expect(services[0].accelerator).toBe('Ctrl+Alt+Right');
    expect(services[0].click).toBe(click);
    expect(services[3].submenu).toStrictEqual([{ label: 'Shown' }]);
  });

  it('does not change the template it is given', () => {
    const template = [
      { label: 'View', submenu: [{ label: 'a', visible: false }] },
    ];
    withoutHiddenItems(template);
    expect(template[0].submenu).toHaveLength(1);
  });
});
