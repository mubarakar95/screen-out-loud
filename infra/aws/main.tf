# Tester feedback: one small function and one table, sized to stay inside AWS's always-free limits.
terraform {
  required_version = ">= 1.8"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    archive = { source = "hashicorp/archive", version = "~> 2.7" }
  }
}

variable "region" {
  type    = string
  default = "me-central-1" # UAE
}

variable "tester_key" {
  type      = string
  sensitive = true
  validation {
    condition     = length(var.tester_key) >= 24
    error_message = "Use at least 24 characters."
  }
}

variable "alert_email" {
  description = "Gets an email as soon as anything costs money. Leave empty to skip."
  type        = string
  default     = ""
}

provider "aws" {
  region = var.region
  default_tags { tags = { project = "screen-out-loud" } }
}

resource "aws_dynamodb_table" "feedback" {
  name           = "screen-out-loud-feedback"
  billing_mode   = "PROVISIONED"
  read_capacity  = 1
  write_capacity = 1
  hash_key       = "id"
  attribute {
    name = "id"
    type = "S"
  }
  ttl {
    attribute_name = "expires"
    enabled        = true
  }
}

data "archive_file" "feedback" {
  type        = "zip"
  source_file = "${path.module}/lambda/feedback.py"
  output_path = "${path.module}/.terraform/feedback.zip"
}

resource "aws_iam_role" "feedback" {
  name = "screen-out-loud-feedback"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "lambda.amazonaws.com" } }]
  })
}

resource "aws_iam_role_policy" "feedback" {
  name = "save-feedback-and-write-logs"
  role = aws_iam_role.feedback.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "dynamodb:PutItem", Resource = aws_dynamodb_table.feedback.arn },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.feedback.arn}:*" },
    ]
  })
}

resource "aws_cloudwatch_log_group" "feedback" {
  name              = "/aws/lambda/screen-out-loud-feedback"
  retention_in_days = 7
}

resource "aws_lambda_function" "feedback" {
  function_name    = "screen-out-loud-feedback"
  role             = aws_iam_role.feedback.arn
  runtime          = "python3.12"
  architectures    = ["arm64"]
  handler          = "feedback.handler"
  filename         = data.archive_file.feedback.output_path
  source_code_hash = data.archive_file.feedback.output_base64sha256
  memory_size      = 128
  timeout          = 5
  environment {
    variables = { TABLE = aws_dynamodb_table.feedback.name, TESTER_KEY = var.tester_key }
  }
  depends_on = [aws_cloudwatch_log_group.feedback]
}

resource "aws_lambda_function_url" "feedback" {
  function_name      = aws_lambda_function.feedback.function_name
  authorization_type = "NONE" # the function checks the tester key itself
}

resource "aws_lambda_permission" "feedback_url" {
  statement_id           = "public-url"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.feedback.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_budgets_budget" "zero" {
  count        = var.alert_email == "" ? 0 : 1
  name         = "screen-out-loud-zero-spend"
  budget_type  = "COST"
  limit_amount = "1"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 1
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }
}

output "feedback_url" {
  value = aws_lambda_function_url.feedback.function_url
}
