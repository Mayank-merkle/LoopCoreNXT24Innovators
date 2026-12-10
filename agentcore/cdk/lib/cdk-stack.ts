import {
  AgentCoreApplication,
  AgentCoreMcp,
  AgentCorePaymentManager,
  AgentCorePaymentConnector,
  type AgentCoreProjectSpec,
  type AgentCoreMcpSpec,
  type CustomJWTAuthorizerConfig,
  type HarnessDeploymentConfig,
} from '@aws/agentcore-cdk';
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Read agentcore/.env.local (gitignored, POC-only classic PAT — see
 * pipeline/workspace.py's docstring) for the shared git workspace's
 * credentials, so they can be forwarded to the deployed runtime as env vars.
 * Returns {} if the file doesn't exist, so a fresh clone of this repo with
 * no .env.local still deploys fine (workspace.py falls back to a
 * throwaway local scratch repo with no remote).
 */
function readEnvLocal(): Record<string, string> {
  // Compiled to dist/lib/cdk-stack.js (see cdk.json's "app" + tsconfig's
  // outDir) — three levels up from there lands back at agentcore/, where
  // the real .env.local lives (dist/lib -> dist -> cdk -> agentcore).
  const envPath = path.join(__dirname, '..', '..', '..', '.env.local');
  if (!fs.existsSync(envPath)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const line of fs.readFileSync(envPath, 'utf-8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const idx = trimmed.indexOf('=');
    if (idx === -1) {
      continue;
    }
    result[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return result;
}

/**
 * Harness deployment config: role-scoped fields (for IAM role + container build)
 * plus the full validated spec + its config directory so the L3 construct can
 * synthesize the AWS::BedrockAgentCore::Harness resource.
 */
export type HarnessConfig = HarnessDeploymentConfig;

export interface ManualPaymentConnectorSpec {
  name: string;
  provider: 'CoinbaseCDP' | 'StripePrivy';
  provisionMode?: 'MANUAL';
  credentialName: string;
  credentialProviderArn: string;
}

export interface QuickCreatePaymentConnectorSpec {
  name: string;
  provider: 'CoinbaseCDP';
  provisionMode: 'QUICK_CREATE';
  credentialName?: never;
  credentialProviderArn?: never;
}

export type PaymentConnectorSpec = ManualPaymentConnectorSpec | QuickCreatePaymentConnectorSpec;

export interface PaymentSpec {
  name: string;
  description?: string;
  authorizerType: 'AWS_IAM' | 'CUSTOM_JWT';
  authorizerConfiguration?: { customJWTAuthorizer: CustomJWTAuthorizerConfig };
  autoPayment?: boolean;
  paymentToolAllowlist?: string[];
  networkPreferences?: string[];
  connectors: PaymentConnectorSpec[];
}

export interface AgentCoreStackProps extends StackProps {
  /**
   * The AgentCore project specification containing agents, memories, and credentials.
   */
  spec: AgentCoreProjectSpec;
  /**
   * The MCP specification containing gateways and servers.
   */
  mcpSpec?: AgentCoreMcpSpec;
  /**
   * Credential provider ARNs from deployed state, keyed by credential name.
   */
  credentials?: Record<string, { credentialProviderArn: string; clientSecretArn?: string }>;
  /**
   * Harness role configurations.
   */
  harnesses?: HarnessConfig[];
  /**
   * Parsed connectorParameters for non-S3 KB data sources, keyed by
   * connectorConfigFile path. Forwarded to AgentCoreApplication.
   */
  connectorParametersByFile?: Record<string, Record<string, unknown>>;
  /**
   * Payment specifications with resolved credential provider ARNs.
   */
  paymentSpec?: PaymentSpec[];
}

function toCdkId(name: string): string {
  return name.replace(/_/g, '');
}

/**
 * Decide whether a deployed runtime should receive payment env vars + IAM grants.
 * Payments today only ships a runtime shim for Python HTTP runtimes; injecting
 * AGENTCORE_PAYMENT_* env vars into TypeScript / MCP / A2A / AGUI runtimes
 * would surface env vars they cannot consume and would dilute least-privilege
 * IAM grants for runtimes that never call ProcessPayment.
 */
function isPaymentEligibleAgent(agent: { entrypoint?: string; protocol?: string }): boolean {
  if (agent.protocol && agent.protocol !== 'HTTP') {
    return false;
  }
  const entrypoint = typeof agent.entrypoint === 'string' ? agent.entrypoint : '';
  const entrypointFile = entrypoint.split(':')[0] ?? '';
  return entrypointFile.endsWith('.py');
}

/**
 * CDK Stack that deploys AgentCore infrastructure.
 *
 * This is a thin wrapper that instantiates L3 constructs.
 * All resource logic and outputs are contained within the L3 constructs.
 */
export class AgentCoreStack extends Stack {
  /** The AgentCore application containing all agent environments */
  public readonly application: AgentCoreApplication;

  constructor(scope: Construct, id: string, props: AgentCoreStackProps) {
    super(scope, id, props);

    const { spec, mcpSpec, credentials, harnesses, connectorParametersByFile, paymentSpec } = props;

    // Create AgentCoreApplication with all agents and harness roles
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const appProps: Record<string, unknown> = { spec };
    if (harnesses?.length) {
      appProps.harnesses = harnesses;
    }
    if (connectorParametersByFile && Object.keys(connectorParametersByFile).length > 0) {
      appProps.connectorParametersByFile = connectorParametersByFile;
    }
    if (credentials) {
      appProps.credentials = credentials;
    }
    this.application = new AgentCoreApplication(this, 'Application', appProps as any);

    // Create AgentCoreMcp if there are gateways configured
    if (mcpSpec?.agentCoreGateways && mcpSpec.agentCoreGateways.length > 0) {
      new AgentCoreMcp(this, 'Mcp', {
        projectName: spec.name,
        mcpSpec,
        agentCoreApplication: this.application,
        credentials,
        projectTags: spec.tags,
      });
    }

    // DynamoDB-backed versioned store for the pipeline's stage artifacts
    // (pipeline/store.py's PK feature_id / SK stage_version schema). This
    // table and the runtime role's read/write grant were previously created
    // by hand outside this stack — a reproducibility gap: a fresh account,
    // or `cdk destroy && cdk deploy`, would 404 on the pipeline's first
    // write with no code-level explanation why. Both now come from source.
    const pipelineStateTable = new dynamodb.Table(this, 'PipelineStateTable', {
      tableName: 'loopcore-pipeline-state',
      partitionKey: { name: 'feature_id', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'stage_version', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    for (const env of this.application.environments.values()) {
      pipelineStateTable.grantReadWriteData(env.runtime.role);
    }
    new CfnOutput(this, 'PipelineStateTableName', { value: pipelineStateTable.tableName });

    // Forward the shared git workspace's credentials (pipeline/workspace.py)
    // to every agent environment, so commit_all/rollback_to can actually
    // push to the durable remote instead of silently no-op'ing because the
    // deployed runtime never had GITHUB_TOKEN/LOOPCORE_REPO_URL set. Without
    // this, the previous deploy's workspace.py code was already written to
    // use a remote but the remote was unreachable in the deployed
    // container — the exact bug that produced the "workspace contains only
    // .gitkeep" empty-workspace failure seen in live testing.
    const workspaceEnv = readEnvLocal();
    for (const [key, value] of Object.entries(workspaceEnv)) {
      for (const env of this.application.environments.values()) {
        env.runtime.addEnvironmentVariable(key, value);
      }
    }

    // Invoke proxy: a browser can't hold the IAM creds invoke_agent_runtime
    // needs (SigV4), so this Lambda is the one server-side hop that does —
    // its execution role is the only thing granted
    // bedrock-agentcore:InvokeAgentRuntime, and it's exposed to the
    // frontend via a public Function URL (no API Gateway — that's a
    // separate service outside this project's allowed-services list;
    // Function URLs are a built-in Lambda feature). Replaces the
    // throwaway /tmp/agentcore_client.py dev script with a real deployed
    // service the Next.js app can actually call.
    const environments = [...this.application.environments.values()];
    const primaryRuntimeArn = environments[0]?.runtime.runtimeArn;
    if (primaryRuntimeArn) {
      const invokeProxyFn = new lambda.Function(this, 'InvokeProxyFunction', {
        runtime: lambda.Runtime.PYTHON_3_12,
        handler: 'index.handler',
        // dist/lib -> dist -> cdk -> agentcore -> lambda/invoke-proxy (see readEnvLocal's
        // comment above for why this is three levels, not two).
        code: lambda.Code.fromAsset(path.join(__dirname, '..', '..', '..', 'lambda', 'invoke-proxy')),
        timeout: Duration.seconds(870),
        memorySize: 256,
        environment: { AGENT_RUNTIME_ARN: primaryRuntimeArn },
      });
      for (const env of environments) {
        env.runtime.grantInvoke(invokeProxyFn);
        // grantInvoke only grants on the base runtime ARN, but the actual
        // InvokeAgentRuntime call checks against the runtime-endpoint
        // sub-resource — confirmed live via a real AccessDeniedException
        // naming exactly this ARN shape. Add it explicitly.
        invokeProxyFn.addToRolePolicy(
          new iam.PolicyStatement({
            actions: ['bedrock-agentcore:InvokeAgentRuntime', 'bedrock-agentcore:InvokeAgentRuntimeForUser'],
            resources: [`${env.runtime.runtimeArn}/runtime-endpoint/*`],
          })
        );
      }
      // Self-invoke grant: for the two multi-attempt loop actions
      // (run_self_healing_loop, run_criteria_with_bounceback), index.py
      // dispatches the real work to a second, async ("Event") invocation of
      // this same function instead of blocking the browser's request for
      // however long the loop takes — see index.py's _LONG_RUNNING_ACTIONS
      // comment. That requires the function's own role to be allowed to
      // invoke itself.
      // Neither grantInvoke(invokeProxyFn) nor an identity-based policy via
      // addToRolePolicy work here: both end up adding a statement to this
      // function's own ServiceRoleDefaultPolicy that references the
      // function's own ARN. CDK makes the Function depend on that Policy,
      // so a self-referencing statement there is a real CloudFormation
      // circular dependency (confirmed live — "Circular dependency between
      // resources" on deploy). addPermission instead creates a standalone
      // Lambda::Permission resource (not folded into the role's policy),
      // which the Function does not need to wait on.
      invokeProxyFn.addPermission('AllowSelfInvoke', {
        principal: new iam.ArnPrincipal(invokeProxyFn.role!.roleArn),
        action: 'lambda:InvokeFunction',
      });

      const invokeProxyUrl = invokeProxyFn.addFunctionUrl({
        authType: lambda.FunctionUrlAuthType.NONE,
        cors: {
          allowedOrigins: ['*'],
          allowedMethods: [lambda.HttpMethod.ALL],
          allowedHeaders: ['*'],
        },
      });
      new CfnOutput(this, 'InvokeProxyUrl', { value: invokeProxyUrl.url });
    }

    // Create payment infrastructure via CFN constructs
    if (paymentSpec && paymentSpec.length > 0) {
      for (const payment of paymentSpec) {
        const mgrId = toCdkId(payment.name);
        const manager = new AgentCorePaymentManager(this, `Payment${mgrId}`, {
          projectName: spec.name,
          name: payment.name,
          authorizerType: payment.authorizerType,
          description: payment.description,
          authorizerConfiguration: payment.authorizerConfiguration,
          tags: spec.tags,
        });

        const prefix = `AGENTCORE_PAYMENT_${payment.name.toUpperCase().replace(/-/g, '_')}`;

        // Wire env vars from construct output tokens into eligible agent environments only.
        // See isPaymentEligibleAgent — non-Python or non-HTTP runtimes have no shim that
        // can consume these env vars, and giving them sts:AssumeRole on the
        // ProcessPaymentRole would broaden the privilege surface unnecessarily.
        for (const env of this.application.environments.values()) {
          if (!isPaymentEligibleAgent(env.agent)) {
            continue;
          }
          env.runtime.addEnvironmentVariable(`${prefix}_MANAGER_ARN`, manager.paymentManagerArn);
          env.runtime.addEnvironmentVariable(`${prefix}_PROCESS_PAYMENT_ROLE_ARN`, manager.processPaymentRoleArn);

          // Grant runtime execution role permission to assume the ProcessPaymentRole.
          // The ProcessPaymentRole's trust policy allows AccountRootPrincipal, but the
          // caller still needs sts:AssumeRole on its own role to perform the assumption.
          env.runtime.role.addToPrincipalPolicy(
            new iam.PolicyStatement({
              actions: ['sts:AssumeRole'],
              resources: [manager.processPaymentRoleArn],
            })
          );

          // Grant payment data-plane actions directly to the runtime role.
          //
          // NOTE: This deviates from the canonical role model in the AgentCore Payments
          // beta guide, which assigns Get/List/Create instrument+session actions to a
          // separate ManagementRole and limits the agent's role to ProcessPayment only.
          // The current SDK plugin (AgentCorePaymentsPlugin.generate_payment_header)
          // calls GetPaymentInstrument internally during the 402 auto-pay path, so the
          // runtime role needs read access. CreatePaymentSession is included so
          // `agentcore invoke --auto-session` works without a separate ManagementRole
          // call. Tighten this if the SDK is updated to accept pre-fetched instrument
          // details and split create-session into a backend-only flow.
          env.runtime.role.addToPrincipalPolicy(
            new iam.PolicyStatement({
              actions: [
                'bedrock-agentcore:GetPaymentInstrument',
                'bedrock-agentcore:ListPaymentInstruments',
                'bedrock-agentcore:GetPaymentInstrumentBalance',
                'bedrock-agentcore:GetPaymentSession',
                'bedrock-agentcore:ListPaymentSessions',
                'bedrock-agentcore:CreatePaymentSession',
                'bedrock-agentcore:ProcessPayment',
              ],
              resources: [manager.paymentManagerArn, `${manager.paymentManagerArn}/*`],
            })
          );

          if (payment.autoPayment !== undefined) {
            env.runtime.addEnvironmentVariable(`${prefix}_AUTO_PAYMENT`, String(payment.autoPayment));
          }
          if (payment.paymentToolAllowlist) {
            env.runtime.addEnvironmentVariable(`${prefix}_TOOL_ALLOWLIST`, payment.paymentToolAllowlist.join(','));
          }
          if (payment.networkPreferences) {
            env.runtime.addEnvironmentVariable(`${prefix}_NETWORK_PREFERENCES`, payment.networkPreferences.join(','));
          }
          if (payment.authorizerType === 'CUSTOM_JWT') {
            env.runtime.addEnvironmentVariable(`${prefix}_AUTH_MODE`, 'bearer');
          }
        }

        // Create connectors for this manager
        for (const connector of payment.connectors) {
          const connId = toCdkId(connector.name);
          const schemaConnector =
            connector.provisionMode === 'QUICK_CREATE'
              ? connector
              : {
                  name: connector.name,
                  provider: connector.provider,
                  ...(connector.provisionMode && { provisionMode: connector.provisionMode }),
                  credentialName: connector.credentialName,
                };
          const compatibilityProps = {
            projectName: spec.name,
            paymentManager: manager,
            connector: schemaConnector,
            // Remove these legacy manual fields after the new L3 release is pinned.
            connectorName: connector.name,
            connectorType: connector.provider,
            ...(connector.provisionMode !== 'QUICK_CREATE' && {
              credentialProviderArn: connector.credentialProviderArn,
            }),
          };
          const conn = new AgentCorePaymentConnector(
            this,
            `Payment${mgrId}${connId}`,
            compatibilityProps as unknown as ConstructorParameters<typeof AgentCorePaymentConnector>[2]
          );

          // Wire first connector's ID as env var (eligible agents only)
          if (connector === payment.connectors[0]) {
            for (const env of this.application.environments.values()) {
              if (!isPaymentEligibleAgent(env.agent)) continue;
              env.runtime.addEnvironmentVariable(`${prefix}_CONNECTOR_ID`, conn.paymentConnectorId);
            }
          }

          new CfnOutput(this, `Payment${mgrId}${connId}ConnectorId`, {
            value: conn.paymentConnectorId,
          });
          if (connector.provisionMode === 'QUICK_CREATE') {
            const quickCreateConnector = conn as AgentCorePaymentConnector & {
              paymentConnectorStatus: string;
              authorizationUrl: string;
            };
            new CfnOutput(this, `Payment${mgrId}${connId}ConnectorStatus`, {
              value: quickCreateConnector.paymentConnectorStatus,
            });
            new CfnOutput(this, `Payment${mgrId}${connId}AuthorizationUrl`, {
              value: quickCreateConnector.authorizationUrl,
            });
          }
        }

        // CFN Outputs for post-deploy state parsing
        new CfnOutput(this, `Payment${mgrId}ManagerArn`, {
          value: manager.paymentManagerArn,
        });
        new CfnOutput(this, `Payment${mgrId}ManagerId`, {
          value: manager.paymentManagerId,
        });
        new CfnOutput(this, `Payment${mgrId}ProcessPaymentRoleArn`, {
          value: manager.processPaymentRoleArn,
        });
        new CfnOutput(this, `Payment${mgrId}ResourceRetrievalRoleArn`, {
          value: manager.resourceRetrievalRoleArn,
        });
      }
    }

    // Stack-level output
    new CfnOutput(this, 'StackNameOutput', {
      description: 'Name of the CloudFormation Stack',
      value: this.stackName,
    });
  }
}
