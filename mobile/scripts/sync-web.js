// Copia la última versión de las apps web (raíz del repo) hacia mobile/www,
// para que el proyecto nativo nunca quede desincronizado del código fuente real.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const WWW = path.resolve(__dirname, '..', 'www');

function copyFile(src, dest) {
  fs.copyFileSync(src, dest);
  console.log('sync:', path.relative(ROOT, src), '->', path.relative(path.resolve(__dirname, '..'), dest));
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else copyFile(s, d);
  }
}

copyFile(path.join(ROOT, 'simulacion.html'), path.join(WWW, 'simulacion.html'));
copyFile(path.join(ROOT, 'simulacion-rapida.html'), path.join(WWW, 'simulacion-rapida.html'));
copyFile(path.join(ROOT, 'revision-clinica.html'), path.join(WWW, 'revision-clinica.html'));
copyFile(path.join(ROOT, 'app.html'), path.join(WWW, 'app.html'));
copyFile(path.join(ROOT, 'sw.js'), path.join(WWW, 'sw.js'));
copyFile(path.join(ROOT, 'manifest-app.json'), path.join(WWW, 'manifest-app.json'));
copyFile(path.join(ROOT, 'mila.html'), path.join(WWW, 'mila.html'));
copyFile(path.join(ROOT, 'consumos.html'), path.join(WWW, 'consumos.html'));
copyFile(path.join(ROOT, 'dentista.html'), path.join(WWW, 'dentista.html'));
copyFile(path.join(ROOT, 'smyl-professional-directory.js'), path.join(WWW, 'smyl-professional-directory.js'));
copyFile(path.join(ROOT, 'smyl-professional-directory.css'), path.join(WWW, 'smyl-professional-directory.css'));
copyFile(path.join(ROOT, 'smyl-ui-template-v3.css'), path.join(WWW, 'smyl-ui-template-v3.css'));
copyFile(path.join(ROOT, 'smyl-shell.css'), path.join(WWW, 'smyl-shell.css'));
copyFile(path.join(ROOT, 'smyl-navigation.js'), path.join(WWW, 'smyl-navigation.js'));
copyFile(path.join(ROOT, 'smyl-photo-url-refresh.js'), path.join(WWW, 'smyl-photo-url-refresh.js'));
copyFile(path.join(ROOT, 'smyl-auth-guard.js'), path.join(WWW, 'smyl-auth-guard.js'));
copyFile(path.join(ROOT, 'smyl-account-identity.js'), path.join(WWW, 'smyl-account-identity.js'));
copyFile(path.join(ROOT, 'smyl-access-nav.js'), path.join(WWW, 'smyl-access-nav.js'));
copyFile(path.join(ROOT, 'smyl-access-nav.css'), path.join(WWW, 'smyl-access-nav.css'));
copyFile(path.join(ROOT, 'smyl-my-account.js'), path.join(WWW, 'smyl-my-account.js'));
copyFile(path.join(ROOT, 'smyl-my-account.css'), path.join(WWW, 'smyl-my-account.css'));
copyFile(path.join(ROOT, 'smyl-informed-consent.js'), path.join(WWW, 'smyl-informed-consent.js'));
copyFile(path.join(ROOT, 'smyl-informed-consent.css'), path.join(WWW, 'smyl-informed-consent.css'));
copyFile(path.join(ROOT, 'firma-consentimiento.html'), path.join(WWW, 'firma-consentimiento.html'));
copyFile(path.join(ROOT, 'smyl-consent-signature.js'), path.join(WWW, 'smyl-consent-signature.js'));
copyFile(path.join(ROOT, 'smyl-consent-signature.css'), path.join(WWW, 'smyl-consent-signature.css'));
copyFile(path.join(ROOT, 'smyl-clinical-background.js'), path.join(WWW, 'smyl-clinical-background.js'));
copyFile(path.join(ROOT, 'smyl-oral-exam-records.js'), path.join(WWW, 'smyl-oral-exam-records.js'));
copyFile(path.join(ROOT, 'smyl-oral-exploration.js'), path.join(WWW, 'smyl-oral-exploration.js'));
copyFile(path.join(ROOT, 'smyl-navigation.css'), path.join(WWW, 'smyl-navigation.css'));
copyFile(path.join(ROOT, 'smyl-settings-hub.js'), path.join(WWW, 'smyl-settings-hub.js'));
copyFile(path.join(ROOT, 'smyl-settings-hub.css'), path.join(WWW, 'smyl-settings-hub.css'));
copyFile(path.join(ROOT, 'smyl-task-center.js'), path.join(WWW, 'smyl-task-center.js'));
copyFile(path.join(ROOT, 'smyl-task-center.css'), path.join(WWW, 'smyl-task-center.css'));
copyFile(path.join(ROOT, 'smyl-command-menu.js'), path.join(WWW, 'smyl-command-menu.js'));
copyFile(path.join(ROOT, 'smyl-command-menu.css'), path.join(WWW, 'smyl-command-menu.css'));
copyFile(path.join(ROOT, 'smyl-studio.js'), path.join(WWW, 'smyl-studio.js'));
copyFile(path.join(ROOT, 'smyl-studio.css'), path.join(WWW, 'smyl-studio.css'));
copyFile(path.join(ROOT, 'smyl-vita-samples.js'), path.join(WWW, 'smyl-vita-samples.js'));
copyFile(path.join(ROOT, 'smyl-local-tone.js'), path.join(WWW, 'smyl-local-tone.js'));
copyFile(path.join(ROOT, 'smyl-photo-batch.js'), path.join(WWW, 'smyl-photo-batch.js'));
copyFile(path.join(ROOT, 'smyl-case-model.js'), path.join(WWW, 'smyl-case-model.js'));
copyFile(path.join(ROOT, 'smyl-case-client.js'), path.join(WWW, 'smyl-case-client.js'));
copyFile(path.join(ROOT, 'visual-composition.js'), path.join(WWW, 'visual-composition.js'));
copyFile(path.join(ROOT, 'visual-simulation.js'), path.join(WWW, 'visual-simulation.js'));
copyFile(path.join(ROOT, 'smyl-sim-consent.js'), path.join(WWW, 'smyl-sim-consent.js'));
copyFile(path.join(ROOT, 'smyl-case-rules.js'), path.join(WWW, 'smyl-case-rules.js'));
copyFile(path.join(ROOT, 'smyl-result-rules.js'), path.join(WWW, 'smyl-result-rules.js'));
copyFile(path.join(ROOT, 'smyl-share.js'), path.join(WWW, 'smyl-share.js'));
copyFile(path.join(ROOT, 'smyl-simulation-workspace-v33.css'), path.join(WWW, 'smyl-simulation-workspace-v33.css'));
copyFile(path.join(ROOT, 'smyl-clinical-review-v33.js'), path.join(WWW, 'smyl-clinical-review-v33.js'));
copyFile(path.join(ROOT, 'smyl-clinical-review-v33.css'), path.join(WWW, 'smyl-clinical-review-v33.css'));
copyFile(path.join(ROOT, 'smyl-radiograph-review.js'), path.join(WWW, 'smyl-radiograph-review.js'));
copyFile(path.join(ROOT, 'smyl-radiograph-review.css'), path.join(WWW, 'smyl-radiograph-review.css'));
copyFile(path.join(ROOT, 'smyl-radiograph-workbench.css'), path.join(WWW, 'smyl-radiograph-workbench.css'));
copyFile(path.join(ROOT, 'smyl-professional-v3.js'), path.join(WWW, 'smyl-professional-v3.js'));
copyFile(path.join(ROOT, 'smyl-professional-v3.css'), path.join(WWW, 'smyl-professional-v3.css'));
copyFile(path.join(ROOT, 'smyl-clinic.js'), path.join(WWW, 'smyl-clinic.js'));
copyFile(path.join(ROOT, 'smyl-clinic.css'), path.join(WWW, 'smyl-clinic.css'));
copyFile(path.join(ROOT, 'smyl-patients-directory.css'), path.join(WWW, 'smyl-patients-directory.css'));
copyFile(path.join(ROOT, 'smyl-clinic-admin.js'), path.join(WWW, 'smyl-clinic-admin.js'));
copyFile(path.join(ROOT, 'smyl-clinic-admin.css'), path.join(WWW, 'smyl-clinic-admin.css'));
copyFile(path.join(ROOT, 'smyl-patient-360.js'), path.join(WWW, 'smyl-patient-360.js'));
copyFile(path.join(ROOT, 'smyl-patient-360.css'), path.join(WWW, 'smyl-patient-360.css'));
copyFile(path.join(ROOT, 'smyl-evidence-model.js'), path.join(WWW, 'smyl-evidence-model.js'));
copyFile(path.join(ROOT, 'smyl-evidence-workspace.js'), path.join(WWW, 'smyl-evidence-workspace.js'));
copyFile(path.join(ROOT, 'smyl-evidence-workspace.css'), path.join(WWW, 'smyl-evidence-workspace.css'));
copyFile(path.join(ROOT, 'smyl-evidence-categories.js'), path.join(WWW, 'smyl-evidence-categories.js'));
copyFile(path.join(ROOT, 'smyl-evidence-center.js'), path.join(WWW, 'smyl-evidence-center.js'));
copyFile(path.join(ROOT, 'smyl-evidence-center.css'), path.join(WWW, 'smyl-evidence-center.css'));
copyFile(path.join(ROOT, 'smyl-evidence-center-integration.js'), path.join(WWW, 'smyl-evidence-center-integration.js'));
copyFile(path.join(ROOT, 'smyl-evidence-center-integration.css'), path.join(WWW, 'smyl-evidence-center-integration.css'));
copyFile(path.join(ROOT, 'smyl-clinical-photo-service.js'), path.join(WWW, 'smyl-clinical-photo-service.js'));
copyFile(path.join(ROOT, 'smyl-clinical-photo-review.js'), path.join(WWW, 'smyl-clinical-photo-review.js'));
copyFile(path.join(ROOT, 'smyl-clinical-photo-review.css'), path.join(WWW, 'smyl-clinical-photo-review.css'));
copyFile(path.join(ROOT, 'smyl-patient-cases.js'), path.join(WWW, 'smyl-patient-cases.js'));
copyFile(path.join(ROOT, 'smyl-patient-cases.css'), path.join(WWW, 'smyl-patient-cases.css'));
copyFile(path.join(ROOT, 'smyl-case-workspace.js'), path.join(WWW, 'smyl-case-workspace.js'));
copyFile(path.join(ROOT, 'smyl-case-workspace.css'), path.join(WWW, 'smyl-case-workspace.css'));
copyFile(path.join(ROOT, 'smyl-proposal-model.js'), path.join(WWW, 'smyl-proposal-model.js'));
copyFile(path.join(ROOT, 'smyl-proposal-print.js'), path.join(WWW, 'smyl-proposal-print.js'));
copyFile(path.join(ROOT, 'smyl-proposals.js'), path.join(WWW, 'smyl-proposals.js'));
copyFile(path.join(ROOT, 'smyl-consultorio.js'), path.join(WWW, 'smyl-consultorio.js'));
copyFile(path.join(ROOT, 'smyl-proposals.css'), path.join(WWW, 'smyl-proposals.css'));
copyFile(path.join(ROOT, 'smyl-treatment-quote-stage3.js'), path.join(WWW, 'smyl-treatment-quote-stage3.js'));
copyFile(path.join(ROOT, 'smyl-treatment-quote-stage3.css'), path.join(WWW, 'smyl-treatment-quote-stage3.css'));
copyFile(path.join(ROOT, 'smyl-schedule.js'), path.join(WWW, 'smyl-schedule.js'));
copyFile(path.join(ROOT, 'smyl-ai-scheduling.js'), path.join(WWW, 'smyl-ai-scheduling.js'));
copyFile(path.join(ROOT, 'smyl-ai-scheduling.css'), path.join(WWW, 'smyl-ai-scheduling.css'));
copyFile(path.join(ROOT, 'smyl-schedule.css'), path.join(WWW, 'smyl-schedule.css'));
copyFile(path.join(ROOT, 'smyl-service-catalog-model.js'), path.join(WWW, 'smyl-service-catalog-model.js'));
copyFile(path.join(ROOT, 'smyl-service-catalog.js'), path.join(WWW, 'smyl-service-catalog.js'));
copyFile(path.join(ROOT, 'smyl-service-catalog.css'), path.join(WWW, 'smyl-service-catalog.css'));
copyFile(path.join(ROOT, 'smyl-service-catalog-stage1.css'), path.join(WWW, 'smyl-service-catalog-stage1.css'));
copyFile(path.join(ROOT, 'smyl-inbox.js'), path.join(WWW, 'smyl-inbox.js'));
copyFile(path.join(ROOT, 'smyl-inbox.css'), path.join(WWW, 'smyl-inbox.css'));
for (const file of ['smyl-inbox-ficha.js', 'smyl-chat-media-viewer.js', 'smyl-chat-media-viewer.css', 'smyl-chat-pdf.js']) {
  copyFile(path.join(ROOT, file), path.join(WWW, file));
}
const pdfReader = 'vendor/pdfjs-6.5.438';
copyDir(path.join(ROOT, pdfReader), path.join(WWW, pdfReader));
for (const file of ['vendor/pdf-lib-1.17.1.min.mjs', 'vendor/pdf-lib-1.17.1.LICENSE']) {
  copyFile(path.join(ROOT, file), path.join(WWW, file));
}
copyFile(path.join(ROOT, 'smyl-task-center.js'), path.join(WWW, 'smyl-task-center.js'));
copyFile(path.join(ROOT, 'smyl-schedule-message.js'), path.join(WWW, 'smyl-schedule-message.js'));
copyFile(path.join(ROOT, 'smyl-lana-attention.js'), path.join(WWW, 'smyl-lana-attention.js'));
copyFile(path.join(ROOT, 'smyl-ia-interruptor.js'), path.join(WWW, 'smyl-ia-interruptor.js'));
copyFile(path.join(ROOT, 'smyl-training-autofill.js'), path.join(WWW, 'smyl-training-autofill.js'));
copyFile(path.join(ROOT, 'smyl-ia-interruptor.css'), path.join(WWW, 'smyl-ia-interruptor.css'));
copyFile(path.join(ROOT, 'smyl-daily-home.js'), path.join(WWW, 'smyl-daily-home.js'));
copyFile(path.join(ROOT, 'smyl-daily-home.css'), path.join(WWW, 'smyl-daily-home.css'));
copyFile(path.join(ROOT, 'smyl-dashboard-v2.css'), path.join(WWW, 'smyl-dashboard-v2.css'));
copyFile(path.join(ROOT, 'smyl-clinic-setup.js'), path.join(WWW, 'smyl-clinic-setup.js'));
copyFile(path.join(ROOT, 'smyl-clinic-setup.css'), path.join(WWW, 'smyl-clinic-setup.css'));
copyFile(path.join(ROOT, 'smyl-inventory-routing.js'), path.join(WWW, 'smyl-inventory-routing.js'));
copyFile(path.join(ROOT, 'smyl-inventory-procurement.js'), path.join(WWW, 'smyl-inventory-procurement.js'));
copyFile(path.join(ROOT, 'smyl-inventory-ux.js'), path.join(WWW, 'smyl-inventory-ux.js'));
copyFile(path.join(ROOT, 'smyl-inventory-simple.js'), path.join(WWW, 'smyl-inventory-simple.js'));
copyFile(path.join(ROOT, 'smyl-inventory.js'), path.join(WWW, 'smyl-inventory.js'));
copyFile(path.join(ROOT, 'smyl-inventory.css'), path.join(WWW, 'smyl-inventory.css'));
copyFile(path.join(ROOT, 'smyl-consumption.js'), path.join(WWW, 'smyl-consumption.js'));
copyFile(path.join(ROOT, 'smyl-consumption.css'), path.join(WWW, 'smyl-consumption.css'));
copyFile(path.join(ROOT, 'smyl-sim-consumption.js'), path.join(WWW, 'smyl-sim-consumption.js'));
copyFile(path.join(ROOT, 'banco-simulador.html'), path.join(WWW, 'banco-simulador.html'));
copyFile(path.join(ROOT, 'banco-simulador.js'), path.join(WWW, 'banco-simulador.js'));
copyFile(path.join(ROOT, 'smyl-finance.js'), path.join(WWW, 'smyl-finance.js'));
copyFile(path.join(ROOT, 'smyl-finance.css'), path.join(WWW, 'smyl-finance.css'));
copyFile(path.join(ROOT, 'smyl-xlsx.js'), path.join(WWW, 'smyl-xlsx.js'));
copyFile(path.join(ROOT, 'smyl-reports.js'), path.join(WWW, 'smyl-reports.js'));
copyFile(path.join(ROOT, 'smyl-reports.css'), path.join(WWW, 'smyl-reports.css'));
copyFile(path.join(ROOT, 'smyl-connections.js'), path.join(WWW, 'smyl-connections.js'));
copyFile(path.join(ROOT, 'smyl-connections.css'), path.join(WWW, 'smyl-connections.css'));
for (const file of ['smyl-media-replies.js', 'smyl-media-replies.css']) copyFile(path.join(ROOT, file), path.join(WWW, file));
copyFile(path.join(ROOT, 'smyl-security-center.js'), path.join(WWW, 'smyl-security-center.js'));
copyFile(path.join(ROOT, 'smyl-security-center.css'), path.join(WWW, 'smyl-security-center.css'));
copyFile(path.join(ROOT, 'smyl-google-calendar.js'), path.join(WWW, 'smyl-google-calendar.js'));
copyFile(path.join(ROOT, 'smyl-google-calendar.css'), path.join(WWW, 'smyl-google-calendar.css'));
copyFile(path.join(ROOT, 'smyl-template-catalog.js'), path.join(WWW, 'smyl-template-catalog.js'));
copyFile(path.join(ROOT, 'smyl-templates.js'), path.join(WWW, 'smyl-templates.js'));
copyFile(path.join(ROOT, 'smyl-templates.css'), path.join(WWW, 'smyl-templates.css'));
for (const file of ['smyl-dental-record.js', 'smyl-dental-record.css', 'smyl-dental-dictation.js', 'smyl-dental-dictation.css', 'smyl-radiograph-review.js', 'smyl-radiograph-review.css', 'smyl-radiograph-workbench.css',
  'smyl-radiograph-review-model.js', 'smyl-radiograph-review-store.js', 'smyl-radiograph-analysis-client.js',
  'smyl-radiograph-contracts.js', 'smyl-radiograph-review-model-v2.js', 'smyl-radiograph-review-v2.js', 'smyl-radiograph-review-v2.css', 'smyl-radiograph-report.js', 'smyl-radiograph-report.css', 'smyl-radiograph-longitudinal.js', 'smyl-radiograph-longitudinal.css', 'smyl-radiograph-validation.js', 'smyl-radiograph-validation.css']) {
  copyFile(path.join(ROOT, file), path.join(WWW, file));
}
copyDir(path.join(ROOT, 'icons'), path.join(WWW, 'icons'));
copyDir(path.join(ROOT, 'assets', 'emoji'), path.join(WWW, 'assets', 'emoji'));

console.log('www/ actualizado desde la raíz del repo.');
