import config from '@fisch0920/config/oxlint'

export default {
  extends: [config],
  overrides: [
    {
      files: ['scripts/**/*.mjs', 'video/scripts/**/*.mjs'],
      env: { node: true }
    },
    {
      files: ['video/src/**/*.ts'],
      env: { browser: true }
    }
  ]
}
