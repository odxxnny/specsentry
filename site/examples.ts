import petV1 from '../examples/petstore-v1.yaml';
import petV2 from '../examples/petstore-v2.yaml';

const head = `openapi: 3.1.0
info: { title: Users, version: '1' }
paths:
  /users/{id}:
    get:
      responses:
        '200':
          description: A user
          content:
            application/json:
              schema: { $ref: '#/components/schemas/User' }
components:
  schemas:
`;

export const EXAMPLES: Record<string, [string, string]> = {
  petstore: [petV1, petV2],
  nullable: [
    head + `    User:
      type: object
      required: [id, email]
      properties:
        id: { type: string }
        email: { type: string, format: email }
        nickname: { type: string }
`,
    head + `    User:
      type: object
      required: [id]
      properties:
        id: { type: string }
        email: { type: [string, 'null'], format: email }
        nickname: { type: string, maxLength: 64 }
`,
  ],
  union: [
    head + `    User:
      type: object
      required: [id, login]
      properties:
        id: { type: integer }
        login: { type: string }
`,
    head.replace("schema: { $ref: '#/components/schemas/User' }", `schema:
                oneOf:
                  - $ref: '#/components/schemas/User'
                  - $ref: '#/components/schemas/Bot'`) + `    User:
      type: object
      required: [id, login]
      properties:
        id: { type: integer }
        login: { type: string }
    Bot:
      type: object
      required: [id, app]
      properties:
        id: { type: integer }
        app: { type: string }
`,
  ],
  safe: [
    head + `    User:
      type: object
      required: [id]
      properties:
        id: { type: string }
`,
    head + `    User:
      type: object
      required: [id, createdAt]
      properties:
        id: { type: string }
        createdAt: { type: string, format: date-time }
        avatarUrl: { type: string, format: uri }
`,
  ],
};
