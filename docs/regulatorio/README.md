# Seguimiento regulatorio de las funciones de IA clínica

**No es opinión legal.** Es el registro de lo que se revisó, cuándo, qué se decidió y qué sigue pendiente del asesor regulatorio. El criterio de producto está en `../COFEPRIS_CLASIFICACION_IA.md`: SMYL no diagnostica; muestra apoyos que un profesional confirma o descarta.

## Límite honesto
Los textos oficiales (Ley General de Salud, reglamentos, NOM, lineamientos de software como dispositivo médico) **no son accesibles desde el entorno de desarrollo**. Ningún agente puede afirmar que SMYL cumple una norma ni que la norma vigente dice algo concreto. Lo que se hace aquí es: detectar riesgos, evitar lenguaje y funciones que empujen a «dispositivo médico», y **llevar la lista de preguntas al asesor**.

## Cadencia
- **Antes de cada activación** de un módulo de IA clínica: `cofepris-guard` + decisión escrita del asesor en `REGISTRO.md`.
- **Revisión periódica (propuesta: trimestral)** con el asesor: nuevas disposiciones o criterios de COFEPRIS sobre software y publicidad en salud, y cambios en lo que SMYL hace.
- Cada entrada del registro lleva fecha, quién revisó, fuentes oficiales consultadas **por el asesor** y su conclusión.

## Preguntas abiertas para el asesor (ver también COFEPRIS_CLASIFICACION_IA §4)
1. Clasificación y vía regulatoria de la revisión radiográfica asistida por IA (uso previsto «señales por confirmar», solo profesional).
2. ¿La lectura por modalidad con vocabulario radiológico cambia la clasificación respecto de la señal genérica actual?
3. Leyenda en pantalla exigible para funciones de apoyo.
4. Qué se puede decir (y qué no) en ventas y publicidad sobre estas funciones.
5. Uso de literatura científica en el diseño: ¿se puede citar en pantalla o solo internamente?
6. ¿Señalar zonas incidentales (p. ej. región cervical lateral) con un aviso para que el profesional valore una derivación cambia la clasificación?
7. ¿Señalar signos de relación tercer molar–conducto, que la literatura usa para estratificar riesgo quirúrgico, constituye una función pronóstica?
