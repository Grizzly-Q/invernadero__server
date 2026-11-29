import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ManualIrrigationDto } from './manual-irrigation.controller';
import {
  ManualPumpAckDto,
  ManualPumpFinishedDto,
} from './monitoring/monitoring.dto';

describe('Contrato de riego manual', () => {
  const requestId = '3d819f26-6ef5-4a19-9fa6-eb8120a6f902';
  it('admite minutos enteros y exige una identidad UUID v4', async () => {
    expect(
      await validate(
        plainToInstance(ManualIrrigationDto, { requestId, durationMinutes: 1 }),
      ),
    ).toHaveLength(0);
    for (const durationMinutes of [0, 31, 1.5, '1', null]) {
      expect(
        (
          await validate(
            plainToInstance(ManualIrrigationDto, {
              requestId,
              durationMinutes,
            }),
          )
        ).length,
      ).toBeGreaterThan(0);
    }
    expect(
      (
        await validate(
          plainToInstance(ManualIrrigationDto, {
            requestId: 'otro',
            durationMinutes: 1,
          }),
        )
      ).length,
    ).toBeGreaterThan(0);
  });
  it('distingue aceptación de inicio, parada y fin del temporizador', async () => {
    expect(
      await validate(
        plainToInstance(ManualPumpAckDto, {
          type: 'irrigation.ack',
          requestId,
          action: 'start',
          accepted: true,
        }),
      ),
    ).toHaveLength(0);
    expect(
      await validate(
        plainToInstance(ManualPumpFinishedDto, {
          type: 'irrigation.finished',
          requestId,
          reason: 'finished',
        }),
      ),
    ).toHaveLength(0);
    expect(
      (
        await validate(
          plainToInstance(ManualPumpFinishedDto, {
            type: 'irrigation.finished',
            requestId,
            reason: 'invento',
          }),
        )
      ).length,
    ).toBeGreaterThan(0);
  });
});
