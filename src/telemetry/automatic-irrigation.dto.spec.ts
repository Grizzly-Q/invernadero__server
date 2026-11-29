import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AutomaticIrrigationDto } from './automatic-irrigation.controller';

describe('Configuración automática', () => {
  it('solo admite porcentaje, minutos enteros y activación booleana', async () => {
    const valid = { humidityThreshold: 20, durationMinutes: 1, enabled: true };
    expect(
      await validate(plainToInstance(AutomaticIrrigationDto, valid)),
    ).toHaveLength(0);
    for (const change of [
      { humidityThreshold: -1 },
      { humidityThreshold: 101 },
      { humidityThreshold: 20.123 },
      { humidityThreshold: '20' },
      { durationMinutes: 0 },
      { durationMinutes: 31 },
      { durationMinutes: 1.5 },
      { enabled: 'true' },
      { enabled: null },
    ]) {
      expect(
        (
          await validate(
            plainToInstance(AutomaticIrrigationDto, { ...valid, ...change }),
          )
        ).length,
      ).toBeGreaterThan(0);
    }
  });
});
