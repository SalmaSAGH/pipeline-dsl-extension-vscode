const vscode = require('vscode');

function activate(context) {
    console.log('Pipeline DSL extension is now active!');

    // Validation en temps réel
    let diagnosticCollection = vscode.languages.createDiagnosticCollection('pipeline');
    context.subscriptions.push(diagnosticCollection);

    // Valider lors de l'ouverture ou modification du fichier
    if (vscode.window.activeTextEditor) {
        updateDiagnostics(vscode.window.activeTextEditor.document, diagnosticCollection);
    }

    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(editor => {
            if (editor) {
                updateDiagnostics(editor.document, diagnosticCollection);
            }
        })
    );

    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(e => {
            if (e.document.languageId === 'pipeline') {
                updateDiagnostics(e.document, diagnosticCollection);
            }
        })
    );

    // ==============================
    // INTELLISENSE / AUTO-COMPLÉTION
    // ==============================
    
    // Auto-complétion pour les mots-clés
    const keywordCompletionProvider = vscode.languages.registerCompletionItemProvider('pipeline', {
        provideCompletionItems(document, position) {
            const linePrefix = document.lineAt(position).text.substr(0, position.character);
            const completions = [];

            // Suggestions pour Pipeline
            if (!linePrefix.trim() || linePrefix.trim() === 'P') {
                const pipelineItem = new vscode.CompletionItem('Pipeline', vscode.CompletionItemKind.Keyword);
                pipelineItem.insertText = new vscode.SnippetString('Pipeline ${1:MyPipeline} {\n\t$0\n}');
                pipelineItem.documentation = new vscode.MarkdownString('Define a new CI/CD Pipeline');
                completions.push(pipelineItem);
            }

            // Suggestions pour Trigger
            if (linePrefix.includes('Trigger') || linePrefix.trim() === 'T') {
                ['push', 'merge', 'schedule'].forEach(trigger => {
                    const item = new vscode.CompletionItem(trigger, vscode.CompletionItemKind.EnumMember);
                    item.insertText = trigger;
                    item.documentation = new vscode.MarkdownString(`Trigger pipeline on ${trigger}`);
                    completions.push(item);
                });
            }

            // Suggestions pour Job
            if (linePrefix.trim() === 'J' || linePrefix.trim() === '') {
                const jobItem = new vscode.CompletionItem('Job', vscode.CompletionItemKind.Class);
                jobItem.insertText = new vscode.SnippetString('Job "${1:JobName}"\nscript "${2:command}"\nenvironment ${3|production,staging,testing,development|}');
                jobItem.documentation = new vscode.MarkdownString('Define a new job in the pipeline');
                completions.push(jobItem);
            }

            // Suggestions pour environment
            if (linePrefix.includes('environment')) {
                ['production', 'staging', 'testing', 'development'].forEach(env => {
                    const item = new vscode.CompletionItem(env, vscode.CompletionItemKind.Value);
                    item.insertText = env;
                    item.documentation = new vscode.MarkdownString(`Set environment to ${env}`);
                    completions.push(item);
                });
            }

            // Suggestions pour dependsOn (liste des jobs existants)
            if (linePrefix.includes('dependsOn')) {
                const pipeline = parsePipeline(document.getText());
                pipeline.jobs.forEach(job => {
                    const item = new vscode.CompletionItem(job.name, vscode.CompletionItemKind.Reference);
                    item.insertText = `"${job.name}"`;
                    item.documentation = new vscode.MarkdownString(`Depend on job: ${job.name}`);
                    completions.push(item);
                });
            }

            return completions;
        }
    }, ' ', '"');

    // ==============================
    // HOVER (Info-bulles)
    // ==============================
    
    const hoverProvider = vscode.languages.registerHoverProvider('pipeline', {
        provideHover(document, position) {
            const range = document.getWordRangeAtPosition(position);
            const word = document.getText(range);

            const hoverTexts = {
                'Pipeline': '**Pipeline** - Defines a CI/CD pipeline\n\nSyntax: `Pipeline <name> { ... }`',
                'Job': '**Job** - Defines a job in the pipeline\n\nSyntax: `Job "<name>" script "<command>" environment <env>`',
                'Trigger': '**Trigger** - Defines when the pipeline should run\n\nValues: `push`, `merge`, `schedule`',
                'script': '**script** - Command to execute for this job\n\nExample: `script "mvn clean install"`',
                'environment': '**environment** - Target environment for deployment\n\nValues: `production`, `staging`, `testing`, `development`',
                'dependsOn': '**dependsOn** - Define job dependencies\n\nExample: `dependsOn "Job1", "Job2"`',
                'push': '**push** - Trigger pipeline on git push',
                'merge': '**merge** - Trigger pipeline on merge request',
                'schedule': '**schedule** - Trigger pipeline on schedule',
                'production': '**production** - Production environment (live)',
                'staging': '**staging** - Staging environment (pre-production)',
                'testing': '**testing** - Testing environment',
                'development': '**development** - Development environment'
            };

            if (hoverTexts[word]) {
                return new vscode.Hover(new vscode.MarkdownString(hoverTexts[word]));
            }

            // Hover sur les noms de jobs
            const pipeline = parsePipeline(document.getText());
            const job = pipeline.jobs.find(j => j.name === word);
            if (job) {
                const markdown = new vscode.MarkdownString();
                markdown.appendMarkdown(`**Job: ${job.name}**\n\n`);
                markdown.appendMarkdown(`- **Script:** \`${job.script}\`\n`);
                markdown.appendMarkdown(`- **Environment:** \`${job.environment}\`\n`);
                if (job.dependencies.length > 0) {
                    markdown.appendMarkdown(`- **Dependencies:** ${job.dependencies.join(', ')}\n`);
                }
                return new vscode.Hover(markdown);
            }

            return null;
        }
    });

    // ==============================
    // DOCUMENT SYMBOLS (Outline)
    // ==============================
    
    const documentSymbolProvider = vscode.languages.registerDocumentSymbolProvider('pipeline', {
        provideDocumentSymbols(document) {
            const symbols = [];
            const pipeline = parsePipeline(document.getText());

            // Symbole pour le pipeline
            if (pipeline.name) {
                const pipelineSymbol = new vscode.DocumentSymbol(
                    pipeline.name,
                    `Pipeline (${pipeline.trigger})`,
                    vscode.SymbolKind.Namespace,
                    new vscode.Range(0, 0, document.lineCount - 1, 0),
                    new vscode.Range(0, 0, 0, 100)
                );

                // Ajouter les jobs comme enfants
                pipeline.jobs.forEach(job => {
                    const jobSymbol = new vscode.DocumentSymbol(
                        job.name,
                        `${job.environment}`,
                        vscode.SymbolKind.Function,
                        new vscode.Range(job.line, 0, job.line, 100),
                        new vscode.Range(job.line, 0, job.line, 100)
                    );
                    pipelineSymbol.children.push(jobSymbol);
                });

                symbols.push(pipelineSymbol);
            }

            return symbols;
        }
    });

    // ==============================
    // DEFINITION PROVIDER (Go to Definition)
    // ==============================
    
    const definitionProvider = vscode.languages.registerDefinitionProvider('pipeline', {
        provideDefinition(document, position) {
            const range = document.getWordRangeAtPosition(position, /"([^"]+)"/);
            if (!range) return null;

            const jobName = document.getText(range).replace(/"/g, '');
            const pipeline = parsePipeline(document.getText());
            
            const job = pipeline.jobs.find(j => j.name === jobName);
            if (job) {
                return new vscode.Location(
                    document.uri,
                    new vscode.Position(job.line, 0)
                );
            }

            return null;
        }
    });

    // ==============================
    // REFERENCE PROVIDER (Find All References)
    // ==============================
    
    const referenceProvider = vscode.languages.registerReferenceProvider('pipeline', {
        provideReferences(document, position) {
            const range = document.getWordRangeAtPosition(position, /"([^"]+)"/);
            if (!range) return [];

            const jobName = document.getText(range).replace(/"/g, '');
            const references = [];
            const lines = document.getText().split('\n');

            lines.forEach((line, index) => {
                if (line.includes(`"${jobName}"`)) {
                    const startChar = line.indexOf(`"${jobName}"`);
                    references.push(new vscode.Location(
                        document.uri,
                        new vscode.Range(index, startChar, index, startChar + jobName.length + 2)
                    ));
                }
            });

            return references;
        }
    });

    // ==============================
    // COMMANDES
    // ==============================

    // Commande : Générer le YAML
    let generateYaml = vscode.commands.registerCommand('pipeline.generateYaml', async function () {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('No active editor!');
            return;
        }

        const document = editor.document;
        if (document.languageId !== 'pipeline') {
            vscode.window.showErrorMessage('This is not a .pipeline file!');
            return;
        }

        const text = document.getText();
        
        try {
            const yaml = generateYamlFromPipeline(text);
            const yamlDoc = await vscode.workspace.openTextDocument({
                content: yaml,
                language: 'yaml'
            });
            
            await vscode.window.showTextDocument(yamlDoc, vscode.ViewColumn.Beside);
            vscode.window.showInformationMessage('✅ YAML generated successfully!');
        } catch (error) {
            vscode.window.showErrorMessage('❌ Error generating YAML: ' + error.message);
        }
    });

    // Commande : Valider le pipeline
    let validate = vscode.commands.registerCommand('pipeline.validate', function () {
        const editor = vscode.window.activeTextEditor;
        if (!editor) return;
        updateDiagnostics(editor.document, diagnosticCollection);
        vscode.window.showInformationMessage('Pipeline validation completed!');
    });

    // Commande : Créer un nouveau pipeline
    let newPipeline = vscode.commands.registerCommand('pipeline.newPipeline', async function () {
        const fileName = await vscode.window.showInputBox({
            prompt: 'Enter pipeline name',
            placeHolder: 'MyPipeline'
        });

        if (!fileName) return;

        const template = `Pipeline ${fileName} {
    Trigger push

    Job "Build"
    script "echo 'Building...'"
    environment development

    Job "Test"
    script "echo 'Testing...'"
    environment testing
    dependsOn "Build"

    Job "Deploy"
    script "echo 'Deploying...'"
    environment production
    dependsOn "Test"
}`;

        const doc = await vscode.workspace.openTextDocument({
            content: template,
            language: 'pipeline'
        });

        await vscode.window.showTextDocument(doc);
    });

    context.subscriptions.push(
        generateYaml, 
        validate, 
        newPipeline,
        keywordCompletionProvider,
        hoverProvider,
        documentSymbolProvider,
        definitionProvider,
        referenceProvider
    );
}

function updateDiagnostics(document, diagnosticCollection) {
    if (document.languageId !== 'pipeline') {
        return;
    }

    const text = document.getText();
    const diagnostics = [];
    
    try {
        const pipeline = parsePipeline(text);
        const errors = validatePipeline(pipeline, text);
        
        errors.forEach(err => {
            const range = new vscode.Range(err.line, 0, err.line, 1000);
            const diagnostic = new vscode.Diagnostic(
                range, 
                err.message, 
                err.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error
            );
            diagnostics.push(diagnostic);
        });
    } catch (error) {
        console.error('Validation error:', error);
    }
    
    diagnosticCollection.set(document.uri, diagnostics);
}

function parsePipeline(text) {
    const pipeline = {
        name: '',
        trigger: '',
        jobs: []
    };
    
    const nameMatch = text.match(/Pipeline\s+(\w+)\s*\{?/);
    if (nameMatch) {
        pipeline.name = nameMatch[1];
    }
    
    const triggerMatch = text.match(/Trigger\s+(push|merge|schedule)/);
    if (triggerMatch) {
        pipeline.trigger = triggerMatch[1];
    }
    
    const lines = text.split('\n');
    let currentJob = null;
    
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        
        const jobMatch = line.match(/^Job\s+"([^"]+)"$/);
        if (jobMatch) {
            if (currentJob) {
                pipeline.jobs.push(currentJob);
            }
            
            currentJob = {
                name: jobMatch[1],
                script: '',
                environment: '',
                dependencies: [],
                line: i
            };
            continue;
        }
        
        if (currentJob) {
            const scriptMatch = line.match(/^script\s+"([^"]+)"$/);
            if (scriptMatch) {
                currentJob.script = scriptMatch[1];
                continue;
            }
            
            const envMatch = line.match(/^environment\s+(\w+)$/);
            if (envMatch) {
                currentJob.environment = envMatch[1];
                continue;
            }
            
            const depsMatch = line.match(/^dependsOn\s+(.+)$/);
            if (depsMatch) {
                const depsStr = depsMatch[1];
                const depMatches = depsStr.match(/"([^"]+)"/g);
                if (depMatches) {
                    depMatches.forEach(dep => {
                        currentJob.dependencies.push(dep.replace(/"/g, ''));
                    });
                }
                continue;
            }
        }
        
        if (line === '}' && currentJob) {
            pipeline.jobs.push(currentJob);
            currentJob = null;
        }
    }
    
    if (currentJob) {
        pipeline.jobs.push(currentJob);
    }
    
    return pipeline;
}

function validatePipeline(pipeline, text) {
    const errors = [];
    
    if (!pipeline.name) {
        errors.push({ line: 0, message: 'Pipeline declaration missing', severity: 'error' });
    }
    
    if (!pipeline.trigger) {
        errors.push({ line: 0, message: 'Trigger declaration missing', severity: 'error' });
    } else if (!['push', 'merge', 'schedule'].includes(pipeline.trigger)) {
        errors.push({ line: 0, message: 'Valid Trigger required (push, merge, or schedule)', severity: 'error' });
    }
    
    pipeline.jobs.forEach(job => {
        if (!job.script || job.script.trim() === '') {
            errors.push({ line: job.line, message: 'Job must have a script', severity: 'error' });
        }
        if (!job.environment || job.environment.trim() === '') {
            errors.push({ line: job.line, message: 'Job must have an environment', severity: 'error' });
        }
    });
    
    const hasBuild = pipeline.jobs.some(job => job.name.toLowerCase().includes('build'));
    const hasTest = pipeline.jobs.some(job => job.name.toLowerCase().includes('test'));
    
    if (!hasBuild) {
        errors.push({ line: 0, message: 'Pipeline must contain at least one Build job', severity: 'error' });
    }
    
    if (!hasTest) {
        errors.push({ line: 0, message: 'Pipeline must contain at least one Test job', severity: 'error' });
    }
    
    const jobMap = new Map();
    pipeline.jobs.forEach(job => jobMap.set(job.name, job));
    
    const jobNames = new Set();
    const duplicates = new Set();
    
    pipeline.jobs.forEach(job => {
        if (jobNames.has(job.name)) {
            duplicates.add(job.name);
        }
        jobNames.add(job.name);
    });
    
    pipeline.jobs.forEach(job => {
        if (duplicates.has(job.name)) {
            errors.push({ line: job.line, message: `Duplicate job name: '${job.name}'. Job names must be unique.`, severity: 'error' });
        }
    });
    
    pipeline.jobs.forEach(job => {
        if (job.name.length > 100) {
            errors.push({ line: job.line, message: 'Job name is too long (max 100 characters)', severity: 'error' });
        }
        if (job.name.length < 3) {
            errors.push({ line: job.line, message: 'Job name is too short (min 3 characters recommended)', severity: 'warning' });
        }
    });
    
    pipeline.jobs.forEach(job => {
        job.dependencies.forEach(depName => {
            if (!jobMap.has(depName)) {
                errors.push({ line: job.line, message: `Job depends on non-existent job "${depName}"`, severity: 'error' });
            }
        });
    });
    
    pipeline.jobs.forEach(job => {
        if (job.dependencies.includes(job.name)) {
            errors.push({ line: job.line, message: `Job '${job.name}' cannot depend on itself`, severity: 'error' });
        }
    });
    
    pipeline.jobs.forEach(job => {
        if (hasCycle(job, jobMap, new Set())) {
            errors.push({ line: job.line, message: `Dependency cycle detected for job '${job.name}'`, severity: 'error' });
        }
    });
    
    const validEnvs = ['production', 'staging', 'testing', 'development'];
    pipeline.jobs.forEach(job => {
        if (job.environment && !validEnvs.includes(job.environment.toLowerCase())) {
            errors.push({ line: job.line, message: `Environment '${job.environment}' is not standard. Valid environments: production, staging, testing, development`, severity: 'warning' });
        }
    });
    
    pipeline.jobs.forEach(job => {
        const jobName = job.name.toLowerCase();
        const env = job.environment.toLowerCase();
        
        if (jobName.includes('test') && env === 'production') {
            errors.push({ line: job.line, message: 'Test jobs should not run in production environment', severity: 'warning' });
        }
        
        if (jobName.includes('deploy') && env !== 'production' && env !== 'staging') {
            errors.push({ line: job.line, message: 'Deploy jobs should typically target production or staging environments', severity: 'warning' });
        }
    });
    
    let lastBuildIndex = -1;
    let firstTestIndex = Number.MAX_SAFE_INTEGER;
    let firstDeployIndex = Number.MAX_SAFE_INTEGER;
    
    pipeline.jobs.forEach((job, index) => {
        const jobName = job.name.toLowerCase();
        
        if (jobName.includes('build')) {
            lastBuildIndex = index;
        }
        if (jobName.includes('test') && index < firstTestIndex) {
            firstTestIndex = index;
        }
        if (jobName.includes('deploy') && index < firstDeployIndex) {
            firstDeployIndex = index;
        }
    });
    
    if (firstTestIndex < lastBuildIndex && firstTestIndex !== Number.MAX_SAFE_INTEGER) {
        errors.push({ line: pipeline.jobs[firstTestIndex].line, message: 'Test jobs should typically come after Build jobs', severity: 'warning' });
    }
    
    if (firstDeployIndex < firstTestIndex && firstDeployIndex !== Number.MAX_SAFE_INTEGER && firstTestIndex !== Number.MAX_SAFE_INTEGER) {
        errors.push({ line: pipeline.jobs[firstDeployIndex].line, message: 'Deploy jobs should typically come after Test jobs', severity: 'warning' });
    }
    
    const dangerousCommands = ['rm -rf /', ':(){ :|:& };:', 'mkfs', 'dd if=/dev/zero', '> /dev/sda'];
    
    pipeline.jobs.forEach(job => {
        if (job.script) {
            for (const dangerous of dangerousCommands) {
                if (job.script.includes(dangerous)) {
                    errors.push({ line: job.line, message: `Script contains potentially dangerous command: ${dangerous}`, severity: 'error' });
                    break;
                }
            }
            
            if (job.script.includes('$(') || job.script.includes('`') || job.script.includes(';')) {
                errors.push({ line: job.line, message: 'Script contains command substitution or command chaining. Ensure this is intentional.', severity: 'warning' });
            }
        }
    });
    
    pipeline.jobs.forEach(job => {
        if (job.dependencies.length > 10) {
            errors.push({ line: job.line, message: `Job has too many dependencies (${job.dependencies.length}). Consider refactoring.`, severity: 'warning' });
        }
    });
    
    const jobCount = pipeline.jobs.length;
    
    if (jobCount === 0) {
        errors.push({ line: 0, message: 'Pipeline must contain at least one job', severity: 'error' });
    } else if (jobCount === 1) {
        errors.push({ line: 0, message: 'Pipeline contains only one job. Consider adding more stages.', severity: 'warning' });
    } else if (jobCount > 50) {
        errors.push({ line: 0, message: `Pipeline has too many jobs (${jobCount}). Consider splitting into multiple pipelines.`, severity: 'warning' });
    }
    
    if (pipeline.jobs.length > 2) {
        const dependents = buildDependentsMap(pipeline.jobs, jobMap);
        
        pipeline.jobs.forEach((job, index) => {
            const hasDependencies = job.dependencies.length > 0;
            const hasDependents = dependents.get(job.name).size > 0;
            
            if (!hasDependencies && !hasDependents && index !== 0 && index !== pipeline.jobs.length - 1) {
                errors.push({ line: job.line, message: `Job '${job.name}' is isolated (no dependencies and no dependents)`, severity: 'warning' });
            }
        });
    }
    
    const hasProductionEnv = pipeline.jobs.some(job => job.environment.toLowerCase() === 'production');
    const hasDeployJob = pipeline.jobs.some(job => job.name.toLowerCase().includes('deploy'));
    
    if (hasProductionEnv && !hasDeployJob) {
        errors.push({ line: 0, message: 'Pipeline targets production but has no Deploy job', severity: 'warning' });
    }
    
    pipeline.jobs.forEach(job => {
        if (job.script && job.script.length > 500) {
            errors.push({ line: job.line, message: `Script is very long (${job.script.length} chars). Consider extracting to a separate file.`, severity: 'warning' });
        }
    });
    
    if (pipeline.jobs.length > 0) {
        const finalJob = pipeline.jobs[pipeline.jobs.length - 1];
        const dependents = buildDependentsMap(pipeline.jobs, jobMap);
        
        pipeline.jobs.forEach(job => {
            if (job !== finalJob) {
                if (!canReachFinalJob(job, finalJob, dependents, new Set())) {
                    errors.push({ line: job.line, message: `Final job '${finalJob.name}' is not reachable from job '${job.name}'`, severity: 'warning' });
                }
            }
        });
    }
    
    return errors;
}

function hasCycle(job, jobMap, visited) {
    if (visited.has(job.name)) {
        return true;
    }
    visited.add(job.name);
    for (const depName of job.dependencies) {
        const depJob = jobMap.get(depName);
        if (depJob && hasCycle(depJob, jobMap, new Set(visited))) {
            return true;
        }
    }
    return false;
}

function buildDependentsMap(jobs, jobMap) {
    const dependents = new Map();
    jobs.forEach(job => {
        dependents.set(job.name, new Set());
    });
    jobs.forEach(job => {
        job.dependencies.forEach(depName => {
            if (dependents.has(depName)) {
                dependents.get(depName).add(job.name);
            }
        });
    });
    return dependents;
}

function canReachFinalJob(current, target, dependents, visited) {
    if (current.name === target.name) {
        return true;
    }
    if (visited.has(current.name)) {
        return false;
    }
    visited.add(current.name);
    const jobsDependingOnCurrent = dependents.get(current.name);
    if (jobsDependingOnCurrent) {
        for (const dependentName of jobsDependingOnCurrent) {
            const dependentJob = { name: dependentName };
            if (canReachFinalJob(dependentJob, target, dependents, visited)) {
                return true;
            }
        }
    }
    return false;
}

function generateYamlFromPipeline(pipelineText) {
    let yaml = '# Generated GitLab CI/CD YAML\n\n';
    const pipeline = parsePipeline(pipelineText);
    
    if (pipeline.name) {
        yaml += `# Pipeline: ${pipeline.name}\n`;
    }
    if (pipeline.trigger) {
        yaml += `# Trigger: ${pipeline.trigger}\n\n`;
    }
    
    yaml += 'stages:\n  - build\n  - test\n  - deploy\n\n';
    
    pipeline.jobs.forEach(job => {
        yaml += `${job.name}:\n`;
        yaml += `  stage: ${inferStage(job.name)}\n`;
        yaml += `  environment: ${job.environment}\n`;
        yaml += `  script:\n`;
        yaml += `    - ${job.script}\n`;
        
        if (job.dependencies.length > 0) {
            yaml += `  needs:\n`;
            job.dependencies.forEach(dep => {
                yaml += `    - ${dep}\n`;
            });
        }
        yaml += '\n';
    });
    
    return yaml;
}

function inferStage(jobName) {
    const lower = jobName.toLowerCase();
    if (lower.includes('build')) return 'build';
    if (lower.includes('test')) return 'test';
    if (lower.includes('deploy')) return 'deploy';
    return 'other';
}

function deactivate() {}

module.exports = {
    activate,
    deactivate
};