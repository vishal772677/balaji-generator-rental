import type { GeneratorOption } from '../types.ts';

export const HERO_IMAGE_URL = '/src/assets/images/hero_industrial_generator_1796527064251.jpg';

export const GENERATOR_OPTIONS: GeneratorOption[] = [
  {
    id: 'VG-020',
    name: 'QuietCube 20 kVA',
    kva: 20,
    sizeGroup: 'Small',
    fuelType: 'Diesel',
    phase: 'Single-Phase 240V',
    dailyRate: 3500,
    noiseLevelDb: 56,
    fuelTankLiters: 75,
    bestFor: 'Clinics, retail shops & small gatherings',
    imageUrl: '/src/assets/images/gen_portable_20kva_1796527064393.jpg',
    summary: 'Compact low-noise unit on locking casters for tight urban sites and backup power.',
  },
  {
    id: 'VG-045',
    name: 'SilentPro 45 kVA',
    kva: 45,
    sizeGroup: 'Small',
    fuelType: 'Diesel',
    phase: 'Three-Phase 400V',
    dailyRate: 5500,
    noiseLevelDb: 61,
    fuelTankLiters: 145,
    bestFor: 'Weddings, offices & mid-size venues',
    imageUrl: '/src/assets/images/gen_commercial_45kva_1796527065002.jpg',
    summary: 'Sound-attenuated canopy built for quiet continuous power at events and offices.',
  },
  {
    id: 'VG-100',
    name: 'TowPower 100 kVA',
    kva: 100,
    sizeGroup: 'Medium',
    fuelType: 'Dual-Fuel',
    phase: 'Three-Phase 400V',
    dailyRate: 9500,
    noiseLevelDb: 65,
    fuelTankLiters: 310,
    bestFor: 'Construction sites, roadworks & workshops',
    imageUrl: '/src/assets/images/gen_commercial_100kva_1796527067057.jpg',
    summary: 'Trailer-mounted commercial set ready for fast highway towing and site hookup.',
  },
  {
    id: 'VG-250',
    name: 'HeavySkid 250 kVA',
    kva: 250,
    sizeGroup: 'Heavy',
    fuelType: 'Diesel',
    phase: 'Three-Phase 400V',
    dailyRate: 18500,
    noiseLevelDb: 69,
    fuelTankLiters: 640,
    bestFor: 'Factories, warehouses & cold storage',
    imageUrl: '/src/assets/images/gen_industrial_250kva_1796527066846.jpg',
    summary: 'Weatherproof industrial prime generator built for heavy machinery and long shifts.',
  },
  {
    id: 'VG-350',
    name: 'GridMaster 350 kVA',
    kva: 350,
    sizeGroup: 'Heavy',
    fuelType: 'Natural Gas',
    phase: 'Three-Phase 400V',
    dailyRate: 26000,
    noiseLevelDb: 70,
    fuelTankLiters: 880,
    bestFor: 'Hospitals, logistics hubs & commercial towers',
    imageUrl: '/src/assets/images/hero_industrial_generator_1796527064251.jpg',
    summary: 'Low-emission enclosed unit engineered for uninterrupted critical commercial backup.',
  },
  {
    id: 'VG-500',
    name: 'PrimeBox 500 kVA',
    kva: 500,
    sizeGroup: 'Heavy',
    fuelType: 'Diesel',
    phase: 'Three-Phase 400V',
    dailyRate: 36000,
    noiseLevelDb: 72,
    fuelTankLiters: 1200,
    bestFor: 'Data centers, plants & large-scale operations',
    imageUrl: '/src/assets/images/gen_prime_500kva_1796527067430.jpg',
    summary: 'Containerized high-output power station with heavy silencing for 24/7 industrial loads.',
  },
];

export const RENTAL_STEPS = [
  {
    step: '01',
    title: 'Submit Your Booking Query',
    detail: 'Share your contact details, site address, required capacity, and dates in under a minute—no account needed.',
  },
  {
    step: '02',
    title: 'Confirm Quote Within 30 Minutes',
    detail: 'Our dispatch coordinator reviews your site access, confirms availability, and shares your final all-inclusive rate.',
  },
  {
    step: '03',
    title: 'Scheduled Delivery & On-Site Setup',
    detail: 'We deliver the load-tested generator on time, connect cabling safely, and provide 24/7 technical backup.',
  },
];

export const INCLUDED_FEATURES = [
  'Load-bank tested and serviced prior to dispatch',
  '24/7 emergency technician & breakdown replacement',
  'Optional heavy-duty cabling & changeover switch',
  'Flexible daily, weekly, and monthly rental terms',
];

export const CUSTOMER_FAQS = [
  {
    question: 'Not sure which kVA generator you need?',
    answer:
      'Pick the closest option in the form and mention what equipment you are powering in the notes (for example, AC units, lighting, motors, or welding machines). Our team will verify the exact safe capacity when we call you back.',
  },
  {
    question: 'How quickly can a generator be delivered?',
    answer:
      'For urgent outages we offer same-day dispatch within metro service areas, typically within 2–4 hours of confirmation. Planned bookings can be scheduled for an exact morning or evening arrival window.',
  },
  {
    question: 'Are delivery, cabling, and fuel included in the daily rate?',
    answer:
      'The daily rate shown covers the generator rental itself. Transport, armored power cables, automatic changeover panels, and diesel refill options are itemized transparently in the quote we confirm before dispatch.',
  },
  {
    question: 'Can I extend or reschedule my rental dates later?',
    answer:
      'Yes. Simply reply to your confirmation message or call our dispatch desk at least 12 hours ahead of pickup to extend your rental or adjust site delivery timing.',
  },
];
