const lanczosCoefficients = [
  676.5203681218851,
  -1259.1392167224028,
  771.3234287776531,
  -176.6150291621406,
  12.507343278686905,
  -0.13857109526572012,
  9.984369578019572e-6,
  1.5056327351493116e-7,
]

export function logGamma(value: number): number {
  if (value < 0.5) {
    return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * value)) - logGamma(1 - value)
  }

  const shifted = value - 1
  let series = 0.9999999999998099
  for (let index = 0; index < lanczosCoefficients.length; index += 1) {
    series += lanczosCoefficients[index] / (shifted + index + 1)
  }
  const sum = shifted + lanczosCoefficients.length - 0.5
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(sum) - sum + Math.log(series)
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const maxIterations = 200
  const epsilon = 3e-14
  const minimum = 1e-300
  const sum = a + b
  const aPlusOne = a + 1
  const aMinusOne = a - 1
  let c = 1
  let d = 1 - (sum * x / aPlusOne)
  if (Math.abs(d) < minimum) d = minimum
  d = 1 / d
  let result = d
  let converged = false

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    const twiceIteration = 2 * iteration
    let coefficient = iteration * (b - iteration) * x
      / ((aMinusOne + twiceIteration) * (a + twiceIteration))
    d = 1 + coefficient * d
    if (Math.abs(d) < minimum) d = minimum
    c = 1 + coefficient / c
    if (Math.abs(c) < minimum) c = minimum
    d = 1 / d
    result *= d * c

    coefficient = -(a + iteration) * (sum + iteration) * x
      / ((a + twiceIteration) * (aPlusOne + twiceIteration))
    d = 1 + coefficient * d
    if (Math.abs(d) < minimum) d = minimum
    c = 1 + coefficient / c
    if (Math.abs(c) < minimum) c = minimum
    d = 1 / d
    const delta = d * c
    result *= delta
    if (Math.abs(delta - 1) <= epsilon) {
      converged = true
      break
    }
  }

  if (!converged) throw new RangeError('The beta-distribution calculation did not converge.')
  return result
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1

  const front = Math.exp(
    logGamma(a + b)
      - logGamma(a)
      - logGamma(b)
      + a * Math.log(x)
      + b * Math.log1p(-x),
  )
  const result = x < (a + 1) / (a + b + 2)
    ? front * betaContinuedFraction(a, b, x) / a
    : 1 - (front * betaContinuedFraction(b, a, 1 - x) / b)

  return Math.min(1, Math.max(0, result))
}

export function twoSidedStudentTPValue(statistic: number, degreesOfFreedom: number): number {
  if (!Number.isFinite(degreesOfFreedom) || degreesOfFreedom <= 0) {
    throw new RangeError('Student-t degrees of freedom must be finite and positive.')
  }
  if (statistic === 0) return 1
  if (!Number.isFinite(statistic)) return 0
  const absoluteStatistic = Math.abs(statistic)
  const squaredStatistic = absoluteStatistic > Math.sqrt(Number.MAX_VALUE)
    ? Number.POSITIVE_INFINITY
    : absoluteStatistic * absoluteStatistic
  const betaArgument = squaredStatistic === Number.POSITIVE_INFINITY
    ? 0
    : degreesOfFreedom / (degreesOfFreedom + squaredStatistic)
  return regularizedIncompleteBeta(betaArgument, degreesOfFreedom / 2, 0.5)
}

export function fDistributionSurvivalPValue(
  statistic: number,
  numeratorDegreesOfFreedom: number,
  denominatorDegreesOfFreedom: number,
): number {
  if (!Number.isFinite(statistic) || statistic < 0
    || !Number.isFinite(numeratorDegreesOfFreedom) || numeratorDegreesOfFreedom <= 0
    || !Number.isFinite(denominatorDegreesOfFreedom) || denominatorDegreesOfFreedom <= 0) {
    throw new RangeError('F-statistic and degrees of freedom must be finite and non-negative/positive.')
  }
  if (statistic === 0) return 1
  const scaledStatistic = statistic * (numeratorDegreesOfFreedom / denominatorDegreesOfFreedom)
  const betaArgument = Number.isFinite(scaledStatistic) ? 1 / (1 + scaledStatistic) : 0
  return regularizedIncompleteBeta(betaArgument, denominatorDegreesOfFreedom / 2, numeratorDegreesOfFreedom / 2)
}

export function studentTCriticalValue(confidenceLevel: number, degreesOfFreedom: number): number {
  if (!Number.isFinite(confidenceLevel) || confidenceLevel <= 0 || confidenceLevel >= 1
    || !Number.isFinite(degreesOfFreedom) || degreesOfFreedom <= 0) {
    throw new RangeError('A confidence level between 0 and 1 and positive degrees of freedom are required.')
  }

  const targetPValue = 1 - confidenceLevel
  let lower = 0
  let upper = 1
  while (twoSidedStudentTPValue(upper, degreesOfFreedom) > targetPValue) {
    upper *= 2
    if (!Number.isFinite(upper)) throw new RangeError('The Student-t critical value could not be represented.')
  }
  for (let iteration = 0; iteration < 80; iteration += 1) {
    const midpoint = lower + (upper - lower) / 2
    if (twoSidedStudentTPValue(midpoint, degreesOfFreedom) > targetPValue) lower = midpoint
    else upper = midpoint
  }
  return lower + (upper - lower) / 2
}

function regularizedGammaQ(shape: number, value: number): number {
  if (value <= 0) return 1
  if (!Number.isFinite(value)) return 0

  const epsilon = 3e-14
  const minimum = 1e-300
  const logScale = shape * Math.log(value) - value - logGamma(shape)
  if (value < shape + 1) {
    let term = 1 / shape
    let sum = term
    let denominator = shape
    for (let iteration = 1; iteration <= 1000; iteration += 1) {
      denominator += 1
      term *= value / denominator
      sum += term
      if (Math.abs(term) <= Math.abs(sum) * epsilon) {
        return Math.max(0, Math.min(1, 1 - sum * Math.exp(logScale)))
      }
    }
    throw new RangeError('The normal-distribution calculation did not converge.')
  }

  let b = value + 1 - shape
  let c = 1 / minimum
  let d = 1 / Math.max(Math.abs(b), minimum) * Math.sign(b || 1)
  let fraction = d
  for (let iteration = 1; iteration <= 1000; iteration += 1) {
    const coefficient = -iteration * (iteration - shape)
    b += 2
    d = coefficient * d + b
    if (Math.abs(d) < minimum) d = minimum
    c = b + coefficient / c
    if (Math.abs(c) < minimum) c = minimum
    d = 1 / d
    const delta = d * c
    fraction *= delta
    if (Math.abs(delta - 1) <= epsilon) {
      return Math.max(0, Math.min(1, Math.exp(logScale) * fraction))
    }
  }
  throw new RangeError('The normal-distribution calculation did not converge.')
}

function standardNormalCDF(value: number): number {
  if (value === 0) return 0.5
  const upperTail = 0.5 * regularizedGammaQ(0.5, (value * value) / 2)
  return value < 0 ? upperTail : 1 - upperTail
}

export function twoSidedStandardNormalPValue(statistic: number): number {
  if (Number.isNaN(statistic)) throw new RangeError('The normal test statistic must not be NaN.')
  return Math.max(0, Math.min(1, 2 * standardNormalCDF(-Math.abs(statistic))))
}

export function chiSquareDistributionSurvivalPValue(statistic: number, degreesOfFreedom: number): number {
  if (!Number.isFinite(statistic) || statistic < 0
    || !Number.isFinite(degreesOfFreedom) || degreesOfFreedom <= 0) {
    throw new RangeError('A non-negative chi-square statistic and positive degrees of freedom are required.')
  }
  return regularizedGammaQ(degreesOfFreedom / 2, statistic / 2)
}

function gaussLegendreRule(count: number): { nodes: number[]; weights: number[] } {
  const nodes = new Array<number>(count)
  const weights = new Array<number>(count)
  const halfCount = Math.ceil(count / 2)
  for (let index = 0; index < halfCount; index += 1) {
    let root = Math.cos(Math.PI * (index + 0.75) / (count + 0.5))
    let derivative = 0
    for (let iteration = 0; iteration < 20; iteration += 1) {
      let previous = 1
      let current = root
      for (let order = 2; order <= count; order += 1) {
        const next = ((2 * order - 1) * root * current - (order - 1) * previous) / order
        previous = current
        current = next
      }
      derivative = count * (root * current - previous) / (root * root - 1)
      const adjustment = current / derivative
      root -= adjustment
      if (Math.abs(adjustment) < 2e-15) break
    }
    const weight = 2 / ((1 - root * root) * derivative * derivative)
    nodes[index] = -root
    nodes[count - 1 - index] = root
    weights[index] = weight
    weights[count - 1 - index] = weight
  }
  return { nodes, weights }
}

const rangeQuadrature = gaussLegendreRule(80)
const varianceQuadrature = gaussLegendreRule(80)

function standardNormalRangeCDF(range: number, groups: number): number {
  if (range <= 0) return 0
  const lower = -9
  const upper = 9
  const midpoint = (lower + upper) / 2
  const halfWidth = (upper - lower) / 2
  let sum = 0
  for (let index = 0; index < rangeQuadrature.nodes.length; index += 1) {
    const value = midpoint + halfWidth * rangeQuadrature.nodes[index]
    const lowerTail = standardNormalCDF(value)
    const upperTail = value > 0
      ? standardNormalCDF(-value) - standardNormalCDF(-value - range)
      : standardNormalCDF(value + range) - lowerTail
    const interval = Math.max(0, upperTail)
    const density = Math.exp(-(value * value) / 2) / Math.sqrt(2 * Math.PI)
    sum += rangeQuadrature.weights[index] * groups * density * (interval ** (groups - 1))
  }
  return Math.max(0, Math.min(1, sum * halfWidth))
}

export function studentizedRangeCDF(
  statistic: number,
  groups: number,
  degreesOfFreedom: number,
): number {
  if (!Number.isFinite(statistic) || statistic < 0
    || !Number.isInteger(groups) || groups < 2
    || !Number.isFinite(degreesOfFreedom) || degreesOfFreedom <= 0) {
    throw new RangeError('A non-negative range statistic, at least two groups, and positive degrees of freedom are required.')
  }
  if (statistic === 0) return 0
  if (statistic > 40) return 1

  const shape = degreesOfFreedom / 2
  const upper = Math.max(degreesOfFreedom + 12 * Math.sqrt(2 * degreesOfFreedom) + 60, 32)
  const lowerLog = Math.max(-36, Math.log(degreesOfFreedom) - 24)
  const upperLog = Math.log(upper)
  let probability = 0

  for (let index = 0; index < varianceQuadrature.nodes.length; index += 1) {
    const node = varianceQuadrature.nodes[index]
    let variance: number
    let logWeight: number
    if (degreesOfFreedom >= 30) {
      const standardDeviation = Math.sqrt(2 * degreesOfFreedom)
      const lower = Math.max(0, degreesOfFreedom - 12 * standardDeviation)
      const upperBound = degreesOfFreedom + 12 * standardDeviation
      variance = (lower + upperBound) / 2
        + ((upperBound - lower) / 2) * node
      const logDensity = (shape - 1) * Math.log(variance)
        - variance / 2
        - shape * Math.log(2)
        - logGamma(shape)
      logWeight = Math.log(varianceQuadrature.weights[index] * (upperBound - lower) / 2)
        + logDensity
    } else {
      const logVariance = (lowerLog + upperLog) / 2
        + ((upperLog - lowerLog) / 2) * node
      variance = Math.exp(logVariance)
      const logDensity = shape * logVariance
        - variance / 2
        - shape * Math.log(2)
        - logGamma(shape)
      logWeight = Math.log(varianceQuadrature.weights[index] * (upperLog - lowerLog) / 2)
        + logDensity
    }
    const scaledRange = statistic * Math.sqrt(variance / degreesOfFreedom)
    probability += Math.exp(logWeight) * standardNormalRangeCDF(scaledRange, groups)
  }
  return Math.max(0, Math.min(1, probability))
}

export function studentizedRangeSurvivalPValue(
  statistic: number,
  groups: number,
  degreesOfFreedom: number,
): number {
  return Math.max(0, Math.min(1, 1 - studentizedRangeCDF(statistic, groups, degreesOfFreedom)))
}

export function studentizedRangeCriticalValue(
  confidenceLevel: number,
  groups: number,
  degreesOfFreedom: number,
): number {
  if (!Number.isFinite(confidenceLevel) || confidenceLevel <= 0 || confidenceLevel >= 1
    || !Number.isInteger(groups) || groups < 2
    || !Number.isFinite(degreesOfFreedom) || degreesOfFreedom <= 0) {
    throw new RangeError('A confidence level between 0 and 1, at least two groups, and positive degrees of freedom are required.')
  }

  let lower = 0
  let upper = 4
  while (studentizedRangeCDF(upper, groups, degreesOfFreedom) < confidenceLevel) {
    upper *= 2
    if (!Number.isFinite(upper)) throw new RangeError('The studentized-range critical value could not be represented.')
  }
  for (let iteration = 0; iteration < 42; iteration += 1) {
    const midpoint = lower + (upper - lower) / 2
    if (studentizedRangeCDF(midpoint, groups, degreesOfFreedom) < confidenceLevel) lower = midpoint
    else upper = midpoint
  }
  return lower + (upper - lower) / 2
}
