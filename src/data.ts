export const PART_IDS = [
  'solar_wing_port',
  'solar_wing_starboard',
  'cockpit_pod',
  'wing_strut_pylons',
  'cockpit_interior',
  'solar_ionization_reactor',
  'twin_ion_engines',
  'laser_cannons',
  'fuel_and_power_cells',
] as const;

export type PartId = typeof PART_IDS[number];

export interface PartInfo {
  id: PartId;
  name: string;
  short: string;
  code: string;
  group: 'Airframe' | 'Mechanical';
  summary: string;
  materials: string;
  function: string;
  origin: string;
  action: string;
  explode: [number, number, number];
  view: [number, number, number];
}

export const PARTS: PartInfo[] = [
  {
    id: 'solar_wing_port', name: 'Port Solar Collector Wing', short: 'Port solar wing', code: 'SW-P', group: 'Airframe',
    summary: 'Hexagonal photovoltaic array, port side.',
    materials: 'Dark solar-collector panels set into a rigid titanium-alloy frame, with reinforced structural ribs radiating from the central hub.',
    function: 'Absorbs solar radiation to feed the ionization reactor. The broad hexagonal wing also acts as an aerodynamic stabilizer in atmosphere and gives the TIE/ln its unmistakable silhouette.',
    origin: 'Manufactured by Sienar Fleet Systems for Imperial starfighter production lines, including the Imperial factory complex on Lothal. Damaged wings are replaced by carrier maintenance crews.',
    action: 'Charge Wing', explode: [3.8, 0, 0], view: [-1, 0.18, 0.65],
  },
  {
    id: 'solar_wing_starboard', name: 'Starboard Solar Collector Wing', short: 'Starboard solar wing', code: 'SW-S', group: 'Airframe',
    summary: 'Hexagonal photovoltaic array, starboard side.',
    materials: 'Photovoltaic collector cells, a load-bearing titanium frame, and a reinforced central mounting hub.',
    function: 'Collects stellar energy on the starboard side and balances the fighter. Both wings supply the reactor, reducing the amount of stored fuel the fighter must carry.',
    origin: 'Produced through Sienar Fleet Systems and Imperial assembly facilities such as Lothal, then issued as part of a complete fighter or as a spare from Imperial fleet depots.',
    action: 'Charge Wing', explode: [-3.8, 0, 0], view: [1, 0.18, 0.65],
  },
  {
    id: 'cockpit_pod', name: 'Spherical Cockpit Pod', short: 'Cockpit pod', code: 'CP-01', group: 'Airframe',
    summary: 'Armored spherical hull with inner liner.',
    materials: 'Welded titanium-alloy armor plating, an armored multi-pane viewport, an inner structural liner, and chamfered mounting collars. There are no deflector shield generators.',
    function: 'Encloses the pilot and the central machinery. Its spherical shape keeps mass low and concentrates protection around the crew station, but the hull is the fighter’s only defense.',
    origin: 'Fabricated and assembled by Sienar Fleet Systems under Imperial military contracts. Imperial factories, including those on Lothal, turned out completed TIE airframes.',
    action: 'Scan Hull', explode: [-0.3, 3.5, 1.8], view: [0.55, 0.2, 1],
  },
  {
    id: 'wing_strut_pylons', name: 'Wing Strut Pylons', short: 'Wing strut pylons', code: 'WP-02', group: 'Airframe',
    summary: 'Flanged structural and power pylons.',
    materials: 'Forged titanium-alloy struts with steel flanges, locking collars, and internal power conduits.',
    function: 'Connect both solar wings to the central pod, carry maneuvering loads, and route collected solar energy inward to the reactor.',
    origin: 'Sienar Fleet Systems structural assemblies, distributed to Imperial shipyards and Star Destroyer hangars for installation and repair.',
    action: 'Trace Conduits', explode: [0, -2.8, -2.0], view: [0.3, 1, 0.8],
  },
  {
    id: 'cockpit_interior', name: 'Cockpit Interior & Avionics', short: 'Cockpit interior', code: 'AV-03', group: 'Mechanical',
    summary: 'Pilot seat, flight controls, T-s8 and N-s6.',
    materials: 'A framed pilot seat with restraints, metal flight yokes, armored instrument housings, and illuminated electronic display panels.',
    function: 'Gives the single pilot direct control of the fighter. The T-s8 targeting computer predicts a target’s course and speed, while the N-s6 Navcon provides navigation data. With no life-support system, the pilot must wear a sealed flight suit.',
    origin: 'Sienar Fleet Systems built the T-s8 targeting computer and fitted the cockpit avionics. Pilots and equipment are assigned through Imperial Navy academies and carrier squadrons.',
    action: 'Run Diagnostics', explode: [-2.8, 0.0, 3.5], view: [1, 0.45, -0.25],
  },
  {
    id: 'solar_ionization_reactor', name: 'SFS I-a2b Solar Ionization Reactor', short: 'Solar ionization reactor', code: 'RX-04', group: 'Mechanical',
    summary: 'Contained plasma core and power distributor.',
    materials: 'A magnetically contained plasma core surrounded by heat-resistant alloy containment rings, radiation shielding, and high-current power couplings.',
    function: 'Converts energy gathered by the solar wings, together with stored fuel, into power for propulsion, weapons, and avionics. Disconnecting it cuts power to every dependent system.',
    origin: 'A Sienar Fleet Systems power plant, installed during TIE/ln assembly and serviced or exchanged by Imperial engineering crews aboard carriers and battle stations.',
    action: 'Pulse Core', explode: [0.2, 0.3, 0.0], view: [1, 0.35, 0.55],
  },
  {
    id: 'twin_ion_engines', name: 'P-s4 Twin Ion Engines', short: 'Twin ion engines', code: 'EN-05', group: 'Mechanical',
    summary: 'Twin main drives and maneuvering thrusters.',
    materials: 'Heat-resistant engine housings, an armored rear bulkhead, electromagnetic acceleration chambers, and paired exhaust nozzles.',
    function: 'Accelerate ionized particles to propel the fighter at up to 100 MGLT. The twin-ion drive produces the piercing screech that makes an approaching TIE so recognizable. Lateral thrusters control yaw and roll.',
    origin: 'Built by Sienar Fleet Systems. The “twin ion engine” gives the TIE series its name; replacement drives are drawn from Imperial Navy maintenance stores.',
    action: 'Rev Engines', explode: [1.5, -0.8, -4.0], view: [0.65, 0.3, -1],
  },
  {
    id: 'laser_cannons', name: 'SFS L-s1 Twin Laser Cannons', short: 'L-s1 laser cannons', code: 'LC-06', group: 'Mechanical',
    summary: 'Forward-firing chin-mounted laser pair.',
    materials: 'Reinforced alloy barrels, electromagnetic focusing coils, energy capacitors, and a chin mounting bracket.',
    function: 'Fire rapid green laser bolts in alternating or synchronized pairs. The forward-facing cannons are the TIE/ln’s primary weapons and are aimed by pointing the whole fighter.',
    origin: 'Sienar Fleet Systems L-s1 armament, fitted to the lower front of the cockpit during assembly and maintained by Imperial armories.',
    action: 'Fire Cannons', explode: [2.1, -1.5, 2.8], view: [0.6, 0.15, 1],
  },
  {
    id: 'fuel_and_power_cells', name: 'Fuel & Power Cells', short: 'Fuel & power cells', code: 'FC-07', group: 'Mechanical',
    summary: 'Pressurized ionized-fuel and storage rack.',
    materials: 'Pressurized metal-alloy fuel cylinders, insulated power-storage cells, pressure regulators, and illuminated charge gauges on a removable rack.',
    function: 'Store the ionized fuel and reserve energy that supplement the solar wings. The fighter carries roughly two days of consumables. Removing this rack starves the engines, weapons, and cockpit systems.',
    origin: 'Supplied as Sienar Fleet Systems modules and replenished by Imperial logistics crews in Star Destroyer and battle-station hangars between sorties.',
    action: 'Pressurize Cells', explode: [-2.5, -1.7, 0.8], view: [-0.8, 0.25, 1],
  },
];

export const PART_MAP = Object.fromEntries(PARTS.map(p => [p.id, p])) as Record<PartId, PartInfo>;
